import type { Schema, SchemaType } from 'mongoose';
import type { NormalizedField } from './fields';
import type { NormalizedResource } from './resource';
import { suggestion } from './util';

interface PathInfo {
  schemaType?: SchemaType;
  /** Ścieżka w obiekcie typu Mixed albo w schemacie z `strict: false`. */
  loose: boolean;
}

function instanceOf(schemaType: SchemaType | undefined): string | undefined {
  if (!schemaType) return undefined;
  const instance = (schemaType as unknown as { instance?: string }).instance;
  return instance === 'ObjectID' ? 'ObjectId' : instance;
}

function resolvePath(schema: Schema, path: string): PathInfo {
  const direct = schema.path(path) as SchemaType | undefined;
  if (direct) return { schemaType: direct, loose: false };
  const parts = path.split('.');
  for (let i = parts.length - 1; i > 0; i--) {
    const head = parts.slice(0, i).join('.');
    const st = schema.path(head) as (SchemaType & { schema?: Schema }) | undefined;
    if (!st) continue;
    if (instanceOf(st) === 'Mixed') return { loose: true };
    if (st.schema) return resolvePath(st.schema, parts.slice(i).join('.'));
    return { loose: false };
  }
  return { loose: (schema as unknown as { get(k: string): unknown }).get('strict') === false };
}

const COMPATIBLE: Record<string, string[]> = {
  text: ['String'],
  textarea: ['String'],
  email: ['String'],
  url: ['String'],
  phone: ['String'],
  number: ['Number', 'Decimal128', 'BigInt', 'Double', 'Int32'],
  date: ['Date'],
  datetime: ['Date'],
  select: ['String', 'Number'],
  toggle: ['Boolean'],
  ref: ['ObjectId', 'String', 'Number', 'UUID'],
  json: ['Mixed', 'Array', 'Embedded', 'Map', 'Subdocument', 'DocumentArray'],
  tags: ['Array', 'Mixed'],
  image: ['String'],
  list: ['Array', 'DocumentArray', 'Mixed'],
};

function storageOf(instance: string | undefined): NormalizedField['storage'] {
  if (instance === 'ObjectId') return 'objectId';
  if (instance === 'String') return 'string';
  if (instance === 'Number') return 'number';
  return instance ? 'other' : undefined;
}

/**
 * Porównuje opisy zasobów z modelami Mongoose. Uzupełnia `field.storage` (jak zapisane są id).
 * Błędy zatrzymują start; ostrzeżenia trafiają do logu.
 */
export function checkResources(resources: Map<string, NormalizedResource>): { errors: string[]; warnings: string[] } {
  const errors: string[] = [];
  const warnings: string[] = [];
  const names = [...resources.keys()];

  for (const resource of resources.values()) {
    const schema = resource.model?.schema as Schema | undefined;
    if (!schema) continue;

    const checkField = (field: NormalizedField, where: string, persisted: boolean) => {
      if (field.type === 'ref') {
        if (field.resource && !resources.has(field.resource)) {
          errors.push(`${where}: wskazuje na zasób „${field.resource}”, którego nie ma${suggestion(field.resource, names)}`);
        }
      }
      if (!persisted) return;
      const info = resolvePath(schema, field.key);
      const instance = instanceOf(info.schemaType);
      if (!info.schemaType) {
        if (info.loose) warnings.push(`${where}: ścieżki nie ma w schemacie modelu (schemat jest luźny, więc to zadziała)`);
        else errors.push(`${where}: w modelu ${resource.model.modelName} nie ma pola „${field.key}”${suggestion(field.key, Object.keys(schema.paths))}`);
        return;
      }
      const options = (info.schemaType as unknown as { options?: { select?: boolean } }).options;
      if (options?.select === false) {
        errors.push(`${where}: pole jest w modelu ukryte (select: false), więc nie może trafić do panelu`);
        return;
      }
      if (instance && !COMPATIBLE[field.type]?.includes(instance)) {
        warnings.push(`${where}: w modelu jest ${instance}, a w opisie type: '${field.type}'`);
      }
      field.storage = storageOf(instance);
    };

    for (const field of resource.fields.values()) checkField(field, `${resource.name}.${field.key}`, true);
    for (const field of resource.fields.values()) {
      for (const other of Object.keys(field.visibleIf || {})) {
        if (other === field.key || !resource.fields.has(other)) {
          errors.push(`${resource.name}.${field.key}.visibleIf: nie ma pola „${other}”${suggestion(other, [...resource.fields.keys()])}`);
        }
      }
    }
    for (const action of resource.actions.values()) {
      for (const field of action.input) checkField(field, `${resource.name}.actions.${action.name}.input.${field.key}`, false);
    }

    for (const view of resource.views.values()) {
      if (view.def.type !== 'related') continue;
      const where = `${resource.name}.views.${view.name}`;
      const target = resources.get(view.def.resource);
      if (!target) {
        errors.push(`${where}: nie ma zasobu „${view.def.resource}”${suggestion(view.def.resource, names)}`);
        continue;
      }
      const field = target.fields.get(view.def.field);
      if (!field) errors.push(`${where}: w zasobie „${target.name}” nie ma pola „${view.def.field}”${suggestion(view.def.field, [...target.fields.keys()])}`);
      else if (field.type !== 'ref' || field.resource !== resource.name) errors.push(`${where}: pole „${target.name}.${view.def.field}” ma być typu ref z resource: '${resource.name}'`);
      for (const column of view.def.columns || []) {
        if (!target.fields.has(column)) errors.push(`${where}.columns: w zasobie „${target.name}” nie ma pola „${column}”`);
      }
    }

    if (resource.softDelete) {
      const info = resolvePath(schema, resource.softDelete);
      const instance = instanceOf(info.schemaType);
      if (!info.schemaType) errors.push(`${resource.name}.softDelete: w modelu nie ma pola „${resource.softDelete}”`);
      else if (instance !== 'Date') errors.push(`${resource.name}.softDelete: pole „${resource.softDelete}” ma być datą (Date), a jest ${instance}`);
    }
  }

  return { errors, warnings };
}

/** Jak zapisane jest `_id` w modelu (ObjectId, tekst, liczba). */
export function idStorage(schema: Schema): NormalizedField['storage'] {
  return storageOf(instanceOf(schema.path('_id') as SchemaType | undefined)) ?? 'objectId';
}

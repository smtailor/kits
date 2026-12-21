import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import express from 'express';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import type { Actor } from '../src/types';

export async function startDb(): Promise<MongoMemoryServer> {
  const server = await MongoMemoryServer.create();
  await mongoose.connect(server.getUri(), { dbName: 'test' });
  return server;
}

export async function stopDb(server: MongoMemoryServer) {
  await mongoose.disconnect();
  await server.stop();
}

export async function clearDb() {
  const collections = await mongoose.connection.db!.collections();
  await Promise.all(collections.map((c) => c.deleteMany({})));
}

/** Modele w stylu ekomis (idusera jako tekst, masy w podschemacie, soft delete). */
export function models() {
  const UserSchema = new mongoose.Schema(
    {
      login: String,
      nazwa: String,
      mail: { type: String, required: true, unique: true, lowercase: true, trim: true },
      password: { type: String, select: false },
      status: { type: String, enum: ['active', 'blocked'], default: 'active' },
      blockedReason: String,
      data_waznosci: Date,
    },
    { collection: 'users' },
  );
  const MassSchema = new mongoose.Schema(
    { opony: { type: Number, default: 0 }, akumulatory_samochodowe: { type: Number, default: 0 } },
    { _id: false, strict: false },
  );
  const VehicleSchema = new mongoose.Schema(
    {
      idusera: { type: String, required: true, index: true },
      marka: String,
      model: String,
      rocznik: String,
      numerVin: String,
      dataWprowadzenia: Date,
      masy: { type: MassSchema, default: () => ({}) },
      deletedAt: { type: Date, default: null },
    },
    { collection: 'pojazds' },
  );
  const User = mongoose.models.TUser || mongoose.model('TUser', UserSchema);
  const Vehicle = mongoose.models.TVehicle || mongoose.model('TVehicle', VehicleSchema);
  return { User, Vehicle };
}

export interface TestClient {
  url: string;
  close(): Promise<void>;
  request(method: string, path: string, body?: unknown, headers?: Record<string, string>): Promise<{ status: number; body: any; headers: Headers }>;
}

export async function serve(app: express.Express): Promise<TestClient> {
  const server: Server = await new Promise((resolve) => {
    const s = app.listen(0, () => resolve(s));
  });
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return {
    url,
    close: () => new Promise((resolve) => server.close(() => resolve())),
    async request(method, path, body, headers = {}) {
      const res = await fetch(url + path, {
        method,
        headers: {
          ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
          ...(method !== 'GET' ? { 'x-smtailor-admin': '1' } : {}),
          ...headers,
        },
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      });
      const text = await res.text();
      let parsed: any = text;
      try {
        parsed = text ? JSON.parse(text) : null;
      } catch {
        /* nie JSON */
      }
      return { status: res.status, body: parsed, headers: res.headers };
    },
  };
}

/** Logowanie w testach: nagłówek `x-test-level` wybiera poziom. */
export function testAuth(req: express.Request): Actor | null {
  const level = req.headers['x-test-level'];
  if (!level) return null;
  return { id: 'tester', name: 'Tester', email: 'tester@example.com', level: level as Actor['level'], via: 'system' };
}

export const asEdit = { 'x-test-level': 'edit' };
export const asView = { 'x-test-level': 'view' };
export const asOwner = { 'x-test-level': 'owner' };

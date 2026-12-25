import { after, before, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import mongoose from 'mongoose';
import type { MongoMemoryServer } from 'mongodb-memory-server';
import { checkSiteContent, smtailor } from '../src';
import { asEdit, asOwner, asView, clearDb, serve, startDb, stopDb, testAuth, type TestClient } from './helpers';

let db: MongoMemoryServer;
let api: TestClient;
let plain: TestClient;
const quiet = { info() {}, warn() {}, error() {} };
const published: number[] = [];
const publishedVersions = () => [...published];

before(async () => {
  db = await startDb();
  const kit = smtailor({
    mongoose,
    express,
    accounts: false,
    authenticate: testAuth,
    logger: quiet,
    site: {
      publish: 'owner',
      onPublish: (info) => {
        published.push(info.version);
        throw new Error('błąd w onPublish nie psuje publikacji');
      },
    },
  });
  const app = express();
  app.use('/smtailor', kit.router());
  api = await serve(app);
  // Aplikacja bez strony: adresy /site nie istnieją.
  const other = smtailor({ mongoose, express, accounts: false, authenticate: testAuth, logger: quiet });
  const app2 = express();
  app2.use('/smtailor', other.router());
  plain = await serve(app2);
});

after(async () => {
  await api.close();
  await plain.close();
  await stopDb(db);
});

beforeEach(clearDb);

const content = (title: string) => ({ contract: 'smtailor.site/1', theme: { accent: '#112233' }, pages: { start: { sections: [{ id: 'hero-1', type: 'hero', data: { title } }] } }, screens: { login: { title: 'Witaj' } } });

test('strona włączona: capabilities, pusta treść publiczna', async () => {
  const caps = await api.request('GET', '/smtailor/capabilities');
  assert.deepEqual(caps.body.site, { contract: 'smtailor.site/1' });
  const pub = await api.request('GET', '/smtailor/site');
  assert.equal(pub.status, 200);
  assert.equal(pub.headers.get('access-control-allow-origin'), '*');
  assert.deepEqual(pub.body, { contract: 'smtailor.site/1', content: null, version: 0, publishedAt: null });
  const state = await api.request('GET', '/smtailor/admin/_site', undefined, asView);
  assert.equal(state.body.revision, 0);
  assert.equal(state.body.canEdit, false);
  assert.equal(state.body.canPublish, false);
  assert.equal((await plain.request('GET', '/smtailor/site')).status, 404);
  assert.equal((await plain.request('GET', '/smtailor/capabilities')).body.site, undefined);
});

test('szkic, konflikt, publikacja, odrzucenie zmian, dziennik', async () => {
  assert.equal((await api.request('GET', '/smtailor/admin/_site')).status, 401);
  assert.equal((await api.request('PUT', '/smtailor/admin/_site/draft', { content: content('A'), revision: 0 }, asView)).status, 403);
  // Bez nagłówka X-Smtailor-Admin (CSRF).
  const csrf = await api.request('PUT', '/smtailor/admin/_site/draft', { content: content('A') }, { ...asEdit, 'x-smtailor-admin': '' });
  assert.equal(csrf.status, 403);

  const first = await api.request('PUT', '/smtailor/admin/_site/draft', { content: content('A'), revision: 0 }, asEdit);
  assert.equal(first.status, 200, JSON.stringify(first.body));
  assert.equal(first.body.revision, 1);
  assert.equal(first.body.dirty, true);
  // Drugi edytor z nieaktualnym stanem.
  const stale = await api.request('PUT', '/smtailor/admin/_site/draft', { content: content('B'), revision: 0 }, asEdit);
  assert.equal(stale.status, 409);
  assert.equal(stale.body.error.code, 'SITE_CONFLICT');
  const second = await api.request('PUT', '/smtailor/admin/_site/draft', { content: content('B'), revision: 1 }, asEdit);
  assert.equal(second.body.revision, 2);

  // Szkic nie jest jeszcze na stronie.
  assert.equal((await api.request('GET', '/smtailor/site')).body.content, null);
  // Publikuje właściciel (opcja publish: 'owner').
  const denied = await api.request('POST', '/smtailor/admin/_site/publish', {}, asEdit);
  assert.equal(denied.status, 403);
  const published = await api.request('POST', '/smtailor/admin/_site/publish', {}, asOwner);
  assert.equal(published.status, 200, JSON.stringify(published.body));
  assert.equal(published.body.version, 1);
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.deepEqual(publishedVersions(), [1]);
  const pub = await api.request('GET', '/smtailor/site');
  assert.equal(pub.body.content.pages.start.sections[0].data.title, 'B');
  assert.equal(pub.body.version, 1);

  const state = await api.request('GET', '/smtailor/admin/_site', undefined, asOwner);
  assert.equal(state.body.dirty, false);
  assert.equal(state.body.canPublish, true);
  assert.equal(state.body.publishedBy.name, 'Tester');

  // Nowy szkic i powrót do opublikowanego.
  await api.request('PUT', '/smtailor/admin/_site/draft', { content: content('C'), revision: state.body.revision }, asEdit);
  assert.equal((await api.request('GET', '/smtailor/admin/_site', undefined, asEdit)).body.dirty, true);
  const discarded = await api.request('POST', '/smtailor/admin/_site/discard', {}, asEdit);
  assert.equal(discarded.status, 200);
  const after = await api.request('GET', '/smtailor/admin/_site', undefined, asEdit);
  assert.equal(after.body.dirty, false);
  assert.equal(after.body.draft.pages.start.sections[0].data.title, 'B');

  const audit = await api.request('GET', '/smtailor/admin/_audit?resource=_site', undefined, asEdit);
  assert.deepEqual(audit.body.items.map((i: any) => i.op), ['discard', 'publish']);
});

test('granice treści strony', async () => {
  assert.throws(() => checkSiteContent([]), /obiektem/);
  assert.throws(() => checkSiteContent({ 'a.b': 1 }), /klucz/);
  assert.throws(() => checkSiteContent({ $set: 1 }), /klucz/);
  assert.throws(() => checkSiteContent({ a: 'x'.repeat(20001) }), /Za długi tekst/);
  assert.throws(() => checkSiteContent({ a: Array.from({ length: 201 }, () => 1) }), /Za długa lista/);
  let deep: any = {};
  const root = deep;
  for (let i = 0; i < 18; i++) deep = deep.a = {};
  assert.throws(() => checkSiteContent(root), /zagnieżdżona/);
  const big = { pages: Object.fromEntries(Array.from({ length: 250 }, (_, i) => [`p${i}`, { t: 'x'.repeat(10000) }])) };
  // Treść strony w kilku językach (ok. 1 MB) mieści się w granicy.
  const languages = { languages: Object.fromEntries(['pl', 'en', 'de', 'pt-br'].map((code) => [code, { pages: Object.fromEntries(Array.from({ length: 25 }, (_, i) => [`p${i}`, { sections: [{ id: 's', type: 't', data: { items: [{ link: { label: 'x'.repeat(10000), href: '/' } }] } }] }])) }])) };
  assert.doesNotThrow(() => checkSiteContent(languages));
  assert.throws(() => checkSiteContent(big), /za duża/);
  const res = await api.request('PUT', '/smtailor/admin/_site/draft', { content: { bad: { 'x y': 1 } }, revision: 0 }, asEdit);
  assert.equal(res.status, 400);
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import type { Field } from '@kiosko/sdk';
import plugin from './index.ts';
import { VERSION } from './version.ts';

const json = (file: string) => JSON.parse(readFileSync(new URL(`../${file}`, import.meta.url), 'utf8'));

test('one version everywhere: package.json, the manifest, the plugin and its User-Agent', () => {
  const pkg = json('package.json');
  assert.equal(plugin.version, pkg.version);
  assert.equal(json('kiosko-manifest.json').version, pkg.version);
  assert.equal(VERSION, pkg.version);
  assert.equal(pkg.kiosko.id, plugin.id);
});

test('its keys and access codes are secret; the addresses it is given are a network risk', () => {
  const [source] = plugin.sources ?? [];
  assert.equal(source?.profiles, true);
  const props = (source!.options as { props: Record<string, Field & { secret?: boolean; risk?: unknown }> }).props;
  assert.equal(props.apiKey?.secret, true);
  assert.equal(props.accessCode?.secret, true);
  assert.equal(props.url?.risk, 'network');
  assert.equal(props.camera?.risk, 'network');
});

test('it only talks to the printers the user names: no programs, no files', () => {
  assert.deepEqual(plugin.permissions, { network: ['user'] });
  assert.deepEqual(plugin.languages, ['en', 'es', 'de', 'zh-Hant', 'zh-Hans']);
});

test('demo data names no real host: every domain in it is an example one', () => {
  const text = JSON.stringify([...(plugin.widgets ?? []).map((w) => w.demo?.({ options: {} as never, now: 0, locale: 'en' })), ...(plugin.sources ?? []).map((s) => s.demo?.({ now: 0, locale: 'en' }))]);
  const domains = [...text.matchAll(/\b(?:[a-z0-9-]+\.)+[a-z]{2,}\b/gi)].map((m) => m[0]).filter((d) => !/^gearbox_housing/.test(d));
  assert.ok(domains.length > 0);
  assert.deepEqual(domains.filter((d) => !/(^|\.)example(\.(com|net|org))?$/.test(d)), []);
});

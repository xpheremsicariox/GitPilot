import assert from 'node:assert/strict';
import test from 'node:test';
import { deployFiles } from '../src/lib/deployFiles';
import { mergeDroppedFiles, readDroppedFile } from '../src/lib/zipTools';

const target = { owner: 'example', repo: 'project', branch: 'feature/upload' };
const base = '/repos/example/project';
const head = 'a'.repeat(40);
const oid = 'b'.repeat(40);
const batch = {
  commitMessage: 'Upload files\nOne batch',
  files: [
    { path: 'src/Unicode.txt', content: 'héllo 🌍', encoding: 'utf8' },
    { path: 'data/photo.jpg', content: 'AP8=\n', encoding: 'base64' },
    { path: 'empty/.gitkeep', content: '', encoding: 'utf8' },
  ],
};

function mockGitHub(commit: () => Response) {
  const requests: { path: string; method: string; body: any }[] = [];
  async function request(path: string, init?: RequestInit) {
    requests.push({ path, method: init?.method ?? 'GET', body: init?.body && JSON.parse(String(init.body)) });
    if (path === base) return Response.json({ html_url: 'https://github.com/example/project' });
    if (path === base + '/git/ref/heads/feature/upload') return Response.json({ object: { sha: head } });
    if (path === '/graphql') return commit();
    return new Response(null, { status: 204 });
  }
  return { requests, request };
}

test('5000 mixed files use one commit guarded by the branch head, then one workflow dispatch', async () => {
  const { request, requests } = mockGitHub(() => Response.json({ data: { createCommitOnBranch: { commit: { oid } } } }));
  const files = [...batch.files];
  while (files.length < 5000) files.push({ path: `assets/${files.length}.jpg`, content: 'AP8=', encoding: 'base64' });
  const result = await deployFiles(target, { ...batch, files, workflowId: 'build.yml' }, request);
  assert.ok(result.ok);
  assert.equal(result.commitSha, oid);
  assert.deepEqual(requests.map(r => [r.method, r.path]), [
    ['GET', base], ['GET', base + '/git/ref/heads/feature/upload'],
    ['POST', '/graphql'], ['POST', base + '/actions/workflows/build.yml/dispatches'],
  ]);
  const { query, variables: { input } } = requests[2].body;
  assert.match(query, /createCommitOnBranch/);
  assert.deepEqual(input.branch, { repositoryNameWithOwner: 'example/project', refName: 'refs/heads/feature/upload' });
  assert.equal(input.expectedHeadOid, head);
  assert.deepEqual(input.message, { headline: 'Upload files', body: 'One batch' });
  assert.equal(input.fileChanges.additions.length, 5000);
  assert.deepEqual(input.fileChanges.additions.slice(0, 3), [
    { path: 'src/Unicode.txt', contents: Buffer.from('héllo 🌍').toString('base64') },
    { path: 'data/photo.jpg', contents: 'AP8=' },
    { path: 'empty/.gitkeep', contents: '' },
  ]);
  assert.deepEqual(requests[3].body, { ref: target.branch });
});

test('invalid batches fail before making any request', async () => {
  const { request, requests } = mockGitHub(() => assert.fail());
  for (const files of [
    [], Array(5001).fill(batch.files[0]), [...batch.files, batch.files[0]],
    [{ path: '../escape.txt', content: 'x' }], [{ path: '.git/config', content: 'x' }],
    [{ path: 'a.bin', content: 'AQ=', encoding: 'base64' }],
    [{ path: 'a.txt', content: 'é'.repeat(2_500_001) }],
  ]) {
    const result = await deployFiles(target, { ...batch, files }, request);
    assert.equal(result.ok, false);
    assert.equal(result.steps[0].id, 'validate');
  }
  assert.equal(requests.length, 0);
});

test('a concurrent change or lost response cannot trigger a retry or workflow', async () => {
  for (const commit of [
    () => Response.json({ errors: [{ message: 'Expected branch to point to a different commit.' }] }),
    () => Response.json({ data: { createCommitOnBranch: null } }),
    () => { throw new Error('network unavailable'); },
  ]) {
    const { request, requests } = mockGitHub(commit);
    const result = await deployFiles(target, { ...batch, workflowId: 'build.yml' }, request);
    assert.equal(result.ok, false);
    assert.equal(result.steps.at(-1)?.status, 'error');
    assert.deepEqual(requests.filter(r => r.method !== 'GET').map(r => r.path), ['/graphql']);
  }
});

test('staging keeps case-distinct paths and replaces only an exact match', async () => {
  const first = await readDroppedFile(new File(['one'], 'a.txt'));
  const second = await readDroppedFile(new File(['two'], 'A.txt'));
  const update = await readDroppedFile(new File(['new'], 'a.txt'));
  assert.deepEqual(mergeDroppedFiles([first], [second, update]), [update, second]);
});

test('an empty repository never gets a partial multi-file commit', async () => {
  const writes: string[] = [];
  async function emptyRepo(path: string, init?: RequestInit) {
    if (path === base) return Response.json({ html_url: 'https://github.com/example/project' });
    if (path.includes('/git/ref/')) return Response.json({ message: 'Git Repository is empty.' }, { status: 409 });
    writes.push(init?.method + ' ' + path);
    return Response.json({ commit: { sha: oid } });
  }
  const blocked = await deployFiles(target, batch, emptyRepo);
  assert.equal(blocked.ok, false);
  assert.equal(writes.length, 0);
  const initial = await deployFiles(target, { ...batch, files: [batch.files[0]] }, emptyRepo);
  assert.ok(initial.ok);
  assert.equal(initial.commitSha, oid);
  assert.deepEqual(writes, ['PUT /repos/example/project/contents/src/Unicode.txt']);
});

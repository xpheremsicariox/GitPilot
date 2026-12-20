import assert from 'node:assert/strict';
import test from 'node:test';
import JSZip from 'jszip';
import { importAnyZipToDropZone, readDroppedFile } from '../src/lib/zipTools';
import { readRepoFile } from '../src/lib/readRepoFile';
import { ghSaveFile } from '../src/lib/githubApi';

async function archive(zip: JSZip) {
  return new File([await zip.generateAsync({ type: 'arraybuffer' })], 'project.zip');
}

test('5000 usable files import, ignored entries do not count, and file 5001 fails', async () => {
  const zip = new JSZip();
  for (let i = 0; i < 5000; i++) zip.file(`project/src/${i}.ts`, 'export {}');
  zip.file('project/node_modules/ignored.js', '');
  const result = await importAnyZipToDropZone(await archive(zip));
  assert.equal(result.files.length, 5000);
  assert.equal(result.skippedCount, 1);
  assert.equal(result.files[4999].repoPath, 'src/4999.ts');
  for(let i=0;i<15001;i++) zip.file('project/extra'+i+'.txt','');
  await assert.rejects(importAnyZipToDropZone(await archive(zip)), /maximum 20000 files/);
});

test('text imports and editor saves use UTF-8 bytes', async () => {
  const text = 'é'.repeat(2_500_000);
  const file = await readDroppedFile(new File([text], 'file.txt'));
  assert.equal(file.content, text);
  assert.equal(file.sizeBytes, 5_000_000);
  await assert.rejects(readDroppedFile(new File([text, '!'], 'file.txt')), /5 MB/);
  const zip = new JSZip().file('file.txt', text + '!');
  await assert.rejects(importAnyZipToDropZone(await archive(zip)), /5 MB/);
  const save = await ghSaveFile('', { owner: 'test', repo: 'repo', branch: 'main' },
    { content: text + '!', filePath: 'file.txt', commitMessage: 'Update' });
  assert.match(save.error ?? '', /5 MB/);
});

test('oversized inputs are rejected before reading them into memory', async () => {
  await assert.rejects(readDroppedFile({ name: 'big.dll', size: 25_000_001 } as File), /25 MB/);
  await assert.rejects(importAnyZipToDropZone({ size: 200_000_001 } as File), /200 MB/);
});

test('compressed binary entries cannot expand past the per-file limit', async () => {
  const zip = new JSZip().file('big.dll', new Uint8Array(25_000_001), { compression: 'DEFLATE' });
  const compressed = await archive(zip);
  assert.ok(compressed.size < 100_000);
  await assert.rejects(importAnyZipToDropZone(compressed), /25 MB/);
});

test('binary files and extracted totals use original bytes before Base64', async () => {
  const bytes = new Uint8Array(25_000_000);
  bytes[bytes.length - 1] = 255;
  const zip = new JSZip().file('one.dll', bytes).file('two.dll', bytes);
  const { files } = await importAnyZipToDropZone(await archive(zip));
  assert.equal(files.length, 2);
  assert.equal(files[0].encoding, 'base64');
  assert.deepEqual(Buffer.from(files[0].content, 'base64'), Buffer.from(bytes));
  for(let i=0;i<9;i++) zip.file('extra'+i+'.dll', bytes);
  await assert.rejects(importAnyZipToDropZone(await archive(zip)), /(250|200) MB/);
});

test('the editor fetches omitted content by SHA and refuses incomplete files', async () => {
  const data = { name: 'a.txt', path: 'a.txt', size: 5_000_000, content: '', sha: 'a'.repeat(40) };
  const text = 'x'.repeat(data.size);
  const file = await readRepoFile(data, async (sha) => {
    assert.equal(sha, data.sha);
    return Response.json({ content: Buffer.from(text).toString('base64') });
  });
  assert.equal(file?.content, text);
  assert.equal(await readRepoFile(data, async () => Response.json({ content: 'YQ==' })), null);
  const large = await readRepoFile({ ...data, size: data.size + 1 }, async () => assert.fail());
  assert.equal(large?.isBinary, true);
});

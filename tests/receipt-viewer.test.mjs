import { readFile } from 'node:fs/promises'
import test from 'node:test'
import assert from 'node:assert/strict'

test('expense receipt opens in an in-app viewer without a blank-target link', async () => {
  const src = await readFile(new URL('../app/finance/commercial/Expenses.jsx', import.meta.url), 'utf8')
  assert.doesNotMatch(src, /target="_blank"/)
  assert.doesNotMatch(src, /href=\{expense\.receipt\}/)
  assert.match(src, /function ReceiptViewer/)
  assert.match(src, /Back to expense details/)
  assert.match(src, /<BpImg className="cm-photo" src=\{src\}/)
  assert.match(src, /<BpImg className="cm-photo" src=\{expense\.receipt\}/)
})

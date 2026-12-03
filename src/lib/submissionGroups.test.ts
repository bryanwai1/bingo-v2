import { test } from 'node:test'
import assert from 'node:assert/strict'
import { groupSubmissions, checklist, kindOf } from './submissionGroups.ts'
import type { BingoPhotoSubmission } from '../types/database.ts'

let n = 0
const sub = (o: Partial<BingoPhotoSubmission>): BingoPhotoSubmission => ({
  id: `s${++n}`, team_id: 't1', task_id: 'k1', scan_id: 'sc1', photo_url: 'u', status: 'pending',
  created_at: `2026-12-03T10:00:${String(n).padStart(2, '0')}Z`, ...o,
})

test('kindOf maps media types to card inputs', () => {
  assert.equal(kindOf({ media_type: undefined }), 'photo')
  assert.equal(kindOf({ media_type: 'image' }), 'photo')
  assert.equal(kindOf({ media_type: 'text' }), 'answer')
  assert.equal(kindOf({ media_type: 'versus' }), 'versus')
})

test('photo, text and versus from one team and card are one group', () => {
  const rows = [sub({ media_type: 'text' }), sub({}), sub({ media_type: 'versus' }), sub({ scan_id: 'sc2' })]
  const g = groupSubmissions(rows)
  assert.equal(g.length, 2)
  const big = g.find(x => x.scanId === 'sc1')!
  assert.deepEqual(big.current.map(kindOf), ['photo', 'versus', 'answer'])
  assert.equal(big.all.length, 3)
})

test('rows with no scan fall back to team + card', () => {
  const g = groupSubmissions([sub({ scan_id: null }), sub({ scan_id: null }), sub({ scan_id: null, task_id: 'k2' })])
  assert.equal(g.length, 2)
})

test('a rejected row replaced by a newer one of the same kind is tucked into earlier', () => {
  const old = sub({ media_type: 'text', status: 'rejected' })
  const fresh = sub({ media_type: 'text', status: 'pending' })
  const [g] = groupSubmissions([old, fresh])
  assert.deepEqual(g.current.map(s => s.id), [fresh.id])
  assert.deepEqual(g.earlier.map(s => s.id), [old.id])
})

test('nothing is dropped: pending, approved and an unreplaced rejection all stay current', () => {
  const rows = [sub({ status: 'approved' }), sub({ media_type: 'text', status: 'rejected' }), sub({ media_type: 'link', status: 'pending' })]
  const [g] = groupSubmissions(rows)
  assert.equal(g.current.length, 3)
  assert.equal(g.earlier.length, 0)
  assert.equal(g.current.length + g.earlier.length, g.all.length)
})

test('groups with something waiting come first, then newest', () => {
  const a = sub({ scan_id: 'a', status: 'approved' })
  const b = sub({ scan_id: 'b', status: 'pending' })
  const c = sub({ scan_id: 'c', status: 'approved' })
  assert.deepEqual(groupSubmissions([a, b, c]).map(g => g.scanId), ['b', 'c', 'a'])
})

test('checklist: photo approved but text still pending is not complete', () => {
  const rows = [sub({ status: 'approved' }), sub({ media_type: 'text', status: 'pending' })]
  const c = checklist({ photo: 'required', answer: 'required' }, rows, false)
  assert.equal(c.complete, false)
  assert.equal(c.completeIfApproved, true)
  assert.deepEqual(c.steps.map(s => s.state), ['approved', 'pending'])
})

test('checklist: a rejected text keeps the card unfinished even if approving the rest', () => {
  const rows = [sub({ status: 'pending' }), sub({ media_type: 'text', status: 'rejected' })]
  const c = checklist({ photo: 'required', answer: 'required' }, rows, false)
  assert.equal(c.completeIfApproved, false)
  assert.equal(c.steps[1].state, 'rejected')
})

test('checklist: a system-checked answer counts without a row', () => {
  const c = checklist({ photo: 'required', answer: 'required' }, [sub({ status: 'approved' })], true)
  assert.equal(c.complete, true)
  assert.equal(c.steps[1].bySystem, true)
})

test('checklist: optional parts do not block completion', () => {
  const c = checklist({ photo: 'required', answer: 'optional' }, [sub({ status: 'approved' })], false)
  assert.equal(c.complete, true)
})

test('answer notes say who judges the text', () => {
  const need = { photo: 'required', answer: 'required' } as const
  const note = (rows: BingoPhotoSubmission[], ok: boolean, checks: boolean) => checklist(need, rows, ok, checks).steps[1].note
  assert.match(note([], true, true)!, /passed.*system/)
  assert.match(note([sub({ media_type: 'text' })], false, false)!, /free text/)
  assert.match(note([], false, true)!, /not passed yet/)
  assert.match(note([], false, false)!, /nothing typed/)
})

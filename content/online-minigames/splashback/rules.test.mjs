import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import vm from 'node:vm'

const html = readFileSync(new URL('./index.html', import.meta.url), 'utf8')
const source = html.match(/<script>\s*(const SplashbackRules[\s\S]*?)<\/script>/u)?.[1]
assert.ok(source)
const R = vm.runInNewContext(source + '\nSplashbackRules')

const seats = ['a', 'b', 'c', 'd']
test('attack blocks and Gold Shot have independent scoring', () => {
  const moves = {
    a: { attack: 'R', shield: 'L', gold: true },
    b: { attack: 'L', shield: 'R', gold: false },
    c: { attack: 'L', shield: 'R', gold: false },
    d: { attack: 'R', shield: 'L', gold: false },
  }
  const result = R.resolve(seats, moves)
  // b shields right: a's rightward attack enters from the left, while c's enters right.
  assert.equal(result.a.score, 6)
  assert.equal(result.a.blockCount, 1)
  assert.equal(result.a.hits, 1)
  assert.equal(result.b.score, 3)
  assert.equal(result.b.blockCount, 1)
  assert.equal(result.b.hits, 1)
  assert.equal(result.c.score, 2)
  assert.equal(result.d.score, 2)
})

test('higher blocks, then latest round, then seed order determine every rank', () => {
  const rows = [
    { id: 'a', score: 9, tiebreaker: 3, roundScores: [5, 4] },
    { id: 'b', score: 9, tiebreaker: 3, roundScores: [4, 5] },
    { id: 'c', score: 9, tiebreaker: 3, roundScores: [4, 5] },
    { id: 'd', score: 10, tiebreaker: 0, roundScores: [5, 5] },
  ]
  assert.deepEqual(
    Array.from(R.rank(rows, ['a', 'c', 'b', 'd']), (r) => r.id),
    ['d', 'c', 'b', 'a']
  )
})

function match(count, seed) {
  const ids = Array.from({ length: count }, (_, i) => String(i))
  const rng = R.random(seed)
  const schedule = R.seatSchedule(ids, rng)
  const history = Object.fromEntries(ids.map((id) => [id, []]))
  const gold = Object.fromEntries(ids.map((id) => [id, 0]))
  const scores = Object.fromEntries(
    ids.map((id) => [id, { id, score: 0, tiebreaker: 0, roundScores: [] }])
  )
  const ties = R.shuffle(ids, rng)
  for (let round = 0; round < 8; round++) {
    const seats = schedule[round]
    assert.equal(new Set(seats).size, count)
    const moves = Object.fromEntries(
      seats.map((actor) => [
        actor,
        R.aiMove({
          actor,
          seats,
          history,
          goldUsed: Boolean(gold[actor]),
          round,
          priorities: {},
          rng,
        }),
      ])
    )
    const outcomes = R.resolve(seats, moves)
    for (const id of ids) {
      assert.ok(['L', 'R'].includes(moves[id].attack))
      assert.ok(['L', 'R'].includes(moves[id].shield))
      gold[id] += Number(moves[id].gold)
      history[id].push(moves[id])
      scores[id].score += outcomes[id].score
      scores[id].tiebreaker += outcomes[id].blockCount
      scores[id].roundScores.push(outcomes[id].score)
      assert.ok(outcomes[id].score >= 0 && outcomes[id].score <= 8)
    }
  }
  for (const id of ids) {
    assert.equal(gold[id], 1)
    assert.equal(
      scores[id].roundScores.reduce((a, b) => a + b, 0),
      scores[id].score
    )
    assert.ok(scores[id].score <= 43)
    assert.ok(scores[id].tiebreaker <= 8)
  }
  const ranked = R.rank(Object.values(scores), ties)
  assert.equal(new Set(ranked.map((r) => r.id)).size, count)
  return JSON.stringify(ranked)
}

test('all supported cast sizes resolve deterministic, conserved, bounded complete results', () => {
  for (let count = 10; count <= 16; count++) {
    for (let seed = 0; seed < 80; seed++) assert.equal(match(count, seed), match(count, seed))
  }
})

test('strategic preference influences attacks without knowing the target choice', () => {
  const ids = ['friend', 'actor', 'enemy']
  const history = {}
  let preferred = 0
  for (let seed = 0; seed < 1000; seed++) {
    const move = R.aiMove({
      actor: 'actor',
      seats: ids,
      history,
      round: 0,
      goldUsed: false,
      priorities: { actor: { friend: -65, enemy: 35 } },
      rng: R.random(seed),
    })
    if (move.attack === 'R') preferred++
  }
  assert.ok(preferred > 650 && preferred < 995, String(preferred))
})

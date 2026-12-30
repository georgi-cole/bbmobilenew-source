import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import vm from 'node:vm'
const html = await readFile(new URL('./index.html', import.meta.url), 'utf8')
const source = html.match(/<script id="rules-engine">([\s\S]*?)<\/script>/)[1]
const rules = vm.runInNewContext(source + '\nCustomsRules')
const roster = (n) => Array.from({ length: n }, (_, i) => ({ id: 'p' + i, name: 'Player ' + i }))
const plain = (value) => JSON.parse(JSON.stringify(value))
const sum = (values) => values.reduce((a, b) => a + b, 0)
const ids = roster(7).map((p) => p.id)
assert.throws(() => rules.createGame(roster(6), 0))
assert.throws(() => rules.createGame(roster(10), 0))
assert.throws(() => rules.createGame([...roster(6), roster(6)[0]], 0))
const sample = rules.createGame(roster(7), 42)
const report = rules.resolveRound(
  sample,
  Object.fromEntries(ids.map((id) => [id, { pack: [0, 6], inspect: true }]))
)
for (const p of Object.values(sample.players)) {
  assert.equal(p.score, 4)
  assert.equal(p.smuggled, 0)
  assert.equal(p.inspections, 2)
  assert.equal(p.inventory.length, 6)
  assert.equal(report[p.id].caughtPoints, 4)
}
const neutral = rules.createGame(roster(7), 31)
const actor = neutral.order[0]
const target = rules.assignments(neutral, actor).target
let enemyCount = 0,
  allyCount = 0
for (let seed = 0; seed < 1000; seed++) {
  const enemy = rules.planBot(neutral, actor, { [actor]: { [target]: 75 } }, rules.rng(seed))
  const ally = rules.planBot(neutral, actor, { [actor]: { [target]: -75 } }, rules.rng(seed))
  enemyCount += Number(enemy.inspect)
  allyCount += Number(ally.inspect)
}
assert.ok(enemyCount > allyCount + 350)
const shadow = rules.createGame(roster(7), 31)
neutral.players[target].inventory = [0, 1, 2, 3]
shadow.players[target].inventory = [4, 5, 6, 7]
assert.deepEqual(
  plain(rules.planBot(neutral, actor, {}, rules.rng(9))),
  plain(rules.planBot(shadow, actor, {}, rules.rng(9)))
)
function play(n, seed) {
  const players = roster(n),
    order = players.map((p) => p.id),
    game = rules.createGame(players, seed)
  const targets = Object.fromEntries(order.map((id) => [id, new Set()]))
  while (game.round < game.rounds) {
    for (const id of order) {
      const pair = rules.assignments(game, id)
      assert.notEqual(pair.target, id)
      assert.notEqual(pair.inspector, id)
      assert.ok(!targets[id].has(pair.target))
      targets[id].add(pair.target)
      assert.equal(rules.assignments(game, pair.target).inspector, id)
    }
    const actions = rules.commitBots(game, {}, null)
    const reports = rules.resolveRound(game, actions)
    assert.equal(
      sum(Object.values(reports).map((r) => r.shipped)),
      sum(Object.values(reports).map((r) => r.roundScore))
    )
    for (const p of Object.values(game.players)) {
      assert.ok(p.inspections >= 0 && p.inspections <= 3)
      assert.ok(p.inventory.length <= 8)
      assert.equal(sum(p.roundScores), p.score)
      assert.ok(p.smuggled <= 14)
    }
  }
  for (const id of order) assert.equal(targets[id].size, n - 1)
  const final = rules.results(game, order)
  assert.equal(new Set(final.map((r) => r.id)).size, n)
  assert.ok(
    final.every(
      (r) => Number.isSafeInteger(r.score) && r.score >= 0 && r.roundScores.length === n - 1
    )
  )
  assert.ok(sum(final.map((r) => r.score)) <= 14 * n)
  return plain(final)
}
for (const n of [7, 8, 9]) {
  const wins = Object.fromEntries(roster(n).map((p) => [p.id, 0]))
  for (let seed = 0; seed < 1000; seed++) {
    const final = play(n, seed)
    assert.deepEqual(final, play(n, seed))
    wins[final[0].id]++
  }
  console.log(n + ' players, neutral same-policy win counts over 1000 seeds:', wins)
  assert.ok(Object.values(wins).every((w) => Math.abs(w - 1000 / n) < 45))
}
const tie = rules.createGame(roster(7), 4)
for (let i = 0; i < tie.rounds; i++) rules.resolveRound(tie, {})
assert.deepEqual(plain(rules.results(tie, [...ids].reverse()).map((r) => r.id)), [...ids].reverse())
console.log(
  'Verified 6000 deterministic matches, resource conservation, round robin and targeting.'
)

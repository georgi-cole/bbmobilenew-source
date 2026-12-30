import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'

const source = readFileSync(new URL('./index.html', import.meta.url), 'utf8')
const script = source.match(/<script id="glass-bloom-rules">([\s\S]*?)<\/script>/)[1]
const sandbox = vm.createContext({})
vm.runInContext(script, sandbox)
const R = sandbox.GlassBloomRules
const plain = (value) => JSON.parse(JSON.stringify(value))

function data(count = 5, seed = 19) {
  const participants = Array.from({ length: count }, (_, i) => ({
    id: 'p' + i,
    name: 'Participant ' + i,
    isHuman: i === 0,
  }))
  const offset = seed % count
  const tieOrder = [...participants.slice(offset), ...participants.slice(0, offset)].map(
    (p) => p.id
  )
  return { seed, participants, tieOrder, humanId: 'p0', timeLimitMs: 150000, targetPriorities: {} }
}

function run(count, seed) {
  const game = R.createGame(data(count, seed))
  const allMoves = []
  for (let round = 0; round < R.ROUNDS; round++) {
    const legal = R.allOptions(game)
    const moves = Object.fromEntries(game.players.map((p) => [p.id, R.decide(game, p, legal)]))
    for (const [id, color] of Object.entries(moves)) {
      assert.ok(legal[id][color].ids.length > 0, 'No legal move in round ' + round)
    }
    allMoves.push(moves)
    const before = game.board.filter((tile) => tile.owners.length).length
    const result = R.resolve(game, moves, legal)
    const after = game.board.filter((tile) => tile.owners.length).length
    assert.ok(after > before)
    for (const player of game.players) {
      const roundResult = result[player.id]
      assert.equal(roundResult.points, 2 * roundResult.exclusive + roundResult.shared)
      assert.equal(player.roundScores.length, round + 1)
      assert.equal(
        player.score,
        player.roundScores.reduce((a, b) => a + b, 0)
      )
    }
    R.advance(game)
  }
  const result = R.rank(game)
  assert.equal(new Set(result.map((p) => p.id)).size, count)
  assert.ok(result.every((p) => p.score >= 0 && p.tiebreaker >= 0 && p.roundScores.length === 9))
  assert.ok(result.every((p, i) => i === 0 || p.score <= result[i - 1].score))
  return { result, allMoves }
}

test('rejects missing, duplicate, ineligible participant IDs and malformed draws', () => {
  assert.equal(R.createGame(data(3)), null)
  assert.equal(R.createGame(data(7)), null)
  const duplicate = data()
  duplicate.participants[0].id = duplicate.participants[1].id
  assert.equal(R.createGame(duplicate), null)
  assert.equal(R.createGame({ ...data(), humanId: 'unknown' }), null)
  assert.equal(R.createGame({ ...data(), tieOrder: ['p0'] }), null)
})

test('every rotating sector has the same colors, eye seals and starting opportunities', () => {
  for (let count = 4; count <= 6; count++) {
    for (let seed = 0; seed < 100; seed++) {
      const game = R.createGame(data(count, seed))
      const pattern = (seat) =>
        game.board
          .filter((tile) => Math.floor(tile.column / R.COLUMNS) === seat)
          .map((tile) => [tile.color, tile.eye])
      for (let seat = 1; seat < count; seat++)
        assert.deepEqual(plain(pattern(0)), plain(pattern(seat)))
      const options = R.allOptions(game)
      const counts = (id) => options[id].map((o) => o.ids.length)
      for (const p of game.players)
        assert.deepEqual(plain(counts(p.id)), plain(counts(game.players[0].id)))
    }
  }
})

test('exclusive pieces score two, contested glass gives everyone one, and seal scores count per owner', () => {
  const game = R.createGame(data())
  game.board[0].eye = true
  const first = game.players[0].id
  const second = game.players[1].id
  const options = Object.fromEntries(
    game.players.map((p, i) => [p.id, [{ color: 0, ids: i === 0 ? [0, 1] : i === 1 ? [0] : [] }]])
  )
  const choices = Object.fromEntries(game.players.map((p) => [p.id, 0]))
  const summary = R.resolve(game, choices, options)
  assert.equal(summary[first].exclusive, 1)
  assert.equal(summary[first].shared, 1)
  assert.equal(summary[first].points, 3)
  assert.equal(summary[second].points, 1)
  assert.equal(summary[first].eye, 1)
  assert.equal(summary[second].eye, 1)
  assert.deepEqual(plain(game.board[0].owners), [first, second])
})

test('a blocked player can reseed and no previously captured glass is recaptured', () => {
  const game = R.createGame(data())
  const p = game.players[0]
  for (const tile of game.board) {
    if (tile.ring === 0 && Math.floor(tile.column / R.COLUMNS) === p.seat)
      tile.owners = [game.players[1].id]
  }
  const choices = R.optionsFor(game, p)
  assert.ok(choices.every((o) => o.reseed && o.ids.length <= 1))
  assert.ok(choices.some((o) => o.ids.length))
  assert.ok(choices.every((o) => o.ids.every((id) => !game.board[id].owners.length)))
})

test('opponents are contested more often than allies with otherwise equal visible options', () => {
  let allies = 0
  let enemies = 0
  for (let seed = 0; seed < 400; seed++) {
    const game = R.createGame(data(4, seed))
    const actor = game.players[0]
    const rival = game.players[1]
    game.board[0].eye = false
    game.board[1].eye = false
    const options = Object.fromEntries(
      game.players.map((p) => [
        p.id,
        [
          { color: 0, ids: [] },
          { color: 1, ids: [] },
        ],
      ])
    )
    options[actor.id] = [
      { color: 0, ids: [0] },
      { color: 1, ids: [1] },
    ]
    options[rival.id] = [
      { color: 0, ids: [0] },
      { color: 1, ids: [] },
    ]
    game.priorities = { [actor.id]: { [rival.id]: -80 } }
    if (R.decide(game, actor, options) === 0) allies++
    game.priorities = { [actor.id]: { [rival.id]: 80 } }
    if (R.decide(game, actor, options) === 0) enemies++
  }
  assert.ok(enemies > allies + 100, 'Enemy conflict: ' + enemies + ', ally conflict: ' + allies)
})

test('ranking uses points, then seals, then reverse rounds, then a precommitted tie order', () => {
  const game = R.createGame(data(5, 0))
  const [a, b, c, d, e] = game.players
  a.score = 12
  a.tiebreaker = 0
  a.roundScores = [12, 0]
  b.score = 11
  b.tiebreaker = 4
  b.roundScores = [11, 0]
  c.score = 11
  c.tiebreaker = 3
  c.roundScores = [1, 10]
  d.score = 11
  d.tiebreaker = 3
  d.roundScores = [6, 5]
  e.score = 11
  e.tiebreaker = 3
  e.roundScores = [6, 5]
  const last = [d.id, e.id].sort((x, y) => game.tieOrder.indexOf(x) - game.tieOrder.indexOf(y))
  assert.deepEqual(plain(R.rank(game).map((p) => p.id)), [a.id, b.id, c.id, ...last])
})

test('all nine rounds conserve contestants and reproduce the same results from the same seed', () => {
  for (let count = 4; count <= 6; count++) {
    for (let seed = 0; seed < 100; seed++) {
      const first = run(count, seed)
      assert.deepEqual(plain(first), plain(run(count, seed)))
    }
  }
})

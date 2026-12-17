import assert from "node:assert/strict";
import { canonicalPartyNames, createTokensInOrder, parkingSquare } from "../../dev/outcome/parking.js";

// Replay noise: a creature that had fallen before the snapshot (absent from it) kept whatever square
// the previous fixture left it on, so the same turn planned differently by run order. Fallen
// creatures now always park on the same squares: the scene's bottom row, from the right corner in.
assert.deepEqual(parkingSquare(0, { columns: 20, rows: 15 }), [19, 14], "first fallen: bottom-right corner");
assert.deepEqual(parkingSquare(2, { columns: 20, rows: 15 }), [17, 14], "third: two squares in");
assert.deepEqual(parkingSquare(25, { columns: 20, rows: 15 }), [14, 13], "past a full row: the row above");
assert.deepEqual(parkingSquare(1, { columns: 20, rows: 15 }), parkingSquare(1, { columns: 20, rows: 15 }), "same input, same square");
// A fight's scene is built by whichever fixture needs it first; with the acting PC listed first, token
// order (and so equal-score tie-breaks) depended on run order. The party is built in name order.
assert.deepEqual(canonicalPartyNames(["Pistolero", "Spellshot", "Drifter"]), ["Drifter", "Pistolero", "Spellshot"]);
assert.deepEqual(canonicalPartyNames(["Spellshot", "Drifter", "Pistolero"]), canonicalPartyNames(["Pistolero", "Spellshot", "Drifter"]), "any fixture of the fight builds the same order");
// One batch create stores tokens in arbitrary order (and the planner's choices follow token order):
// replays create them one at a time, in the spec's order.
const calls = [];
const fakeScene = { createEmbeddedDocuments: async (type, docs) => { calls.push([type, docs.map((doc) => doc.name)]); return docs.map((doc) => ({ ...doc, created: true })); } };
const made = await createTokensInOrder(fakeScene, [{ name: "B" }, { name: "A" }, { name: "C" }]);
assert.deepEqual(calls, [["Token", ["B"]], ["Token", ["A"]], ["Token", ["C"]]], "one create per token, in order");
assert.deepEqual(made.map((doc) => doc.name), ["B", "A", "C"]);
console.log("Replay parking tests passed.");

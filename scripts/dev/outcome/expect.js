// Fixture expectations for the replay runners (Node and browser), with alternatives:
//   { kind: "anyOf", options: [ [exp...], [exp...] ] }
// passes when every expectation in at least one option passes. Every other kind goes to the shared
// planner checker (engine/planner/fixture-expect.js), unchanged.
import { checkExpectations as checkPlain } from "../../engine/planner/fixture-expect.js";

function checkAnyOf(plan, board, { options } = {}) {
  if (!Array.isArray(options) || !options.length) return "anyOf has no options";
  const misses = [];
  for (const [index, option] of options.entries()) {
    const result = checkExpectations(plan, board, Array.isArray(option) ? option : [option]);
    if (result.pass) return null;
    misses.push(`${index + 1}: ${result.failures.join("; ")}`);
  }
  return `anyOf: no option passes [${misses.join(" | ")}]`;
}

export function checkExpectations(plan, board, expectations = []) {
  const failures = [];
  for (const expectation of expectations ?? []) {
    if (expectation?.kind === "anyOf") {
      const failure = checkAnyOf(plan, board, expectation);
      if (failure) failures.push(failure);
    } else {
      failures.push(...checkPlain(plan, board, [expectation]).failures);
    }
  }
  return { pass: failures.length === 0, failures };
}

// Every plain expectation, anyOf options opened up (for "does this fixture check X anywhere").
export function flattenExpectations(expectations = []) {
  return (expectations ?? []).flatMap((expectation) => (expectation?.kind === "anyOf"
    ? (expectation.options ?? []).flatMap((option) => flattenExpectations(Array.isArray(option) ? option : [option]))
    : [expectation]));
}

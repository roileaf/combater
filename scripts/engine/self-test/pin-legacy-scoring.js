// Imported first by self-test.js: the suite's tests were written against the legacy plan scoring.
// In Foundry the "Planning engine" setting defaults to the outcome engine, and some tests leave a
// settings stub behind, so pin the suite to legacy; outcome tests set their mode explicitly.
globalThis.__combaterPlanScoring = "legacy";

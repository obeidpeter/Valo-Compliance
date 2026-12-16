# Golden samples

Each guided template's pages, kept as text: what "Copy text" copies from the page its Word file and
PDF print. `src/lib/golden-samples.test.ts` compares each with the page the code prints now, line
for line, and the files with that page, word for word (UAT-03; docs/architecture/acceptance-pack.md,
"The golden samples").

For each of the twelve templates there are four, made from the synthetic answers in
`../golden-samples.ts`:

- `<template>-questions-at-length.txt`: its questions answered at length, printed as a finished file;
- `<template>-questions-required-only.txt`: only what its questions require, printed as a finished file;
- `<template>-incomplete-draft.txt`: those answers with the first required one left out, printed as a draft;
- `<template>-v2-form.txt`: its v2 form with every question answered, printed as a finished file.

A change to what a template prints fails the test until the samples are written again with
`pnpm --filter @workspace/api-server run golden-samples:write`. Read the difference before committing
it. The samples were printed by the code; the tests check that the files print them and that they hold
their answers. No person has yet read them as correct.

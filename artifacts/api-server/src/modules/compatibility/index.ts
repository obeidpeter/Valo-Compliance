/**
 * The compatibility module's public entry: OPS-007's checks of a host, which the operator's command
 * `dist/host-compatibility.mjs` runs (docs/architecture/host-compatibility.md). Code outside
 * artifacts/api-server/src/modules/compatibility imports only this file (repository rule
 * `module-boundary`); tests may import the module's files directly.
 */
export * from "./host-compatibility";
export * from "./host-network";

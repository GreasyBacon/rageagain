// set up global namespace for worker environment
import * as makeServiceWorkerEnv from 'service-worker-mock'
declare var global: any

// Node 21+ defines some of the globals that service-worker-mock supplies
// (notably `navigator`) as getter-only accessors, so a plain Object.assign
// throws "Cannot set property navigator". Define each property instead.
const env: Record<string, unknown> = makeServiceWorkerEnv()

for (const key of Object.keys(env)) {
  Object.defineProperty(global, key, {
    value: env[key],
    writable: true,
    configurable: true,
    enumerable: true,
  })
}

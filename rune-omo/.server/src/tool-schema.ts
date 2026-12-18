/**
 * Merge the legacy oh-my-openagent subagent arguments into the host's native
 * subagent input schema.
 *
 * OpenCode 2.5+ hands the plugin an Effect Schema codec as the native input,
 * while older hosts (and plain tools) use a JSON Schema object. The old
 * transform assumed JSON Schema and spread the codec, which replaced the real
 * fields (agent / description / prompt / model / sessionID) with a broken
 * object the host passed through as-is. Converting the codec to JSON Schema
 * first keeps the native fields and lets the legacy aliases sit beside them.
 */
import { Schema } from "effect"

type AnyRecord = Record<string, unknown>

/** True for plain objects that can carry schema keywords. */
function isRecord(value: unknown): value is AnyRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

/** Convert an Effect Schema codec into the JSON Schema the host exposes to models. */
function effectSchemaToJson(schema: unknown): AnyRecord | undefined {
  if (!Schema.isSchema(schema)) return undefined
  const document = Schema.toJsonSchemaDocument(schema, { onExcessProperty: "error" })
  if (Object.keys(document.definitions).length === 0) return document.schema as AnyRecord
  return { ...(document.schema as AnyRecord), $defs: document.definitions }
}

/** Convert a Standard JSON Schema (draft 2020-12) codec into a plain JSON Schema. */
function standardSchemaToJson(schema: unknown): AnyRecord | undefined {
  if (!isRecord(schema)) return undefined
  const standard = schema["~standard"]
  if (!isRecord(standard) || !isRecord(standard.jsonSchema)) return undefined
  const jsonSchema = standard.jsonSchema
  if (typeof jsonSchema.input !== "function") return undefined
  const converted = jsonSchema.input({ target: "draft-2020-12" })
  return isRecord(converted) ? converted : undefined
}

/** Normalize any tool input schema the host accepts into a plain JSON Schema object. */
export function toJsonInputSchema(input: unknown): AnyRecord | undefined {
  if (!isRecord(input)) return effectSchemaToJson(input)
  if (isRecord(input.properties)) return input
  return effectSchemaToJson(input) ?? standardSchemaToJson(input) ?? input
}

/**
 * Add the legacy subagent keys to the native subagent input schema.
 * The native required fields stay, except agent: legacy calls may supply the
 * agent through subagent_type or category instead, so only description and
 * prompt stay required and the execute wrapper maps the alias to agent.
 */
export function addLegacySubagentProperties(
  input: unknown,
  legacy: Readonly<Record<string, unknown>>,
): unknown {
  const schema = toJsonInputSchema(input)
  if (!schema) return input
  const properties = isRecord(schema.properties) ? { ...schema.properties } : {}
  for (const [key, value] of Object.entries(legacy)) {
    if (!(key in properties)) properties[key] = value
  }
  const next: AnyRecord = { ...schema, type: "object", properties }
  if (Array.isArray(schema.required)) {
    const required = schema.required.filter((key) => key !== "agent")
    if (required.length > 0) next.required = required
    else delete next.required
  }
  return next
}

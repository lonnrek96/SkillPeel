export interface SchemaValidationResult {
  valid: boolean;
  errors: string[];
}

interface JsonSchemaNode {
  type?: string;
  enum?: unknown[];
  required?: string[];
  additionalProperties?: boolean;
  minLength?: number;
  minimum?: number;
  properties?: Record<string, JsonSchemaNode>;
  items?: JsonSchemaNode;
}

function validateNode(
  value: unknown,
  schema: JsonSchemaNode,
  path: string,
  errors: string[]
): void {
  if (schema.enum && !schema.enum.includes(value)) {
    errors.push(`${path}: value ${JSON.stringify(value)} is not in enum`);
    return;
  }

  if (schema.type) {
    if (schema.type === "object") {
      if (value === null || typeof value !== "object" || Array.isArray(value)) {
        errors.push(`${path}: expected object`);
        return;
      }
    } else if (schema.type === "array") {
      if (!Array.isArray(value)) {
        errors.push(`${path}: expected array`);
        return;
      }
    } else if (schema.type === "integer") {
      if (typeof value !== "number" || !Number.isInteger(value)) {
        errors.push(`${path}: expected integer`);
        return;
      }
    } else if (schema.type === "number") {
      if (typeof value !== "number" || Number.isNaN(value)) {
        errors.push(`${path}: expected number`);
        return;
      }
    } else if (typeof value !== schema.type) {
      errors.push(`${path}: expected ${schema.type}`);
      return;
    }
  }

  if (typeof value === "string" && schema.minLength !== undefined) {
    if (value.length < schema.minLength) {
      errors.push(`${path}: string shorter than ${schema.minLength}`);
    }
  }

  if (typeof value === "number" && schema.minimum !== undefined) {
    if (value < schema.minimum) {
      errors.push(`${path}: number less than ${schema.minimum}`);
    }
  }

  if (
    value !== null &&
    typeof value === "object" &&
    !Array.isArray(value)
  ) {
    const obj = value as Record<string, unknown>;
    if (schema.required) {
      for (const reqKey of schema.required) {
        if (!(reqKey in obj)) {
          errors.push(`${path}: missing required property '${reqKey}'`);
        }
      }
    }
    if (schema.properties) {
      for (const [k, propSchema] of Object.entries(schema.properties)) {
        if (k in obj) {
          validateNode(obj[k], propSchema, `${path}.${k}`, errors);
        }
      }
      if (schema.additionalProperties === false) {
        for (const k of Object.keys(obj)) {
          if (!(k in schema.properties)) {
            errors.push(`${path}: unexpected additional property '${k}'`);
          }
        }
      }
    }
  }

  if (Array.isArray(value) && schema.items) {
    for (let i = 0; i < value.length; i += 1) {
      validateNode(value[i], schema.items, `${path}[${i}]`, errors);
    }
  }
}

export function validateAgainstSchema(
  data: unknown,
  schema: Record<string, unknown>
): SchemaValidationResult {
  const errors: string[] = [];
  validateNode(data, schema as JsonSchemaNode, "$", errors);
  return { valid: errors.length === 0, errors };
}

import { EngineError } from "./errors.ts";

export type EngineValue =
  | number
  | string
  | boolean
  | null
  | undefined
  | Record<string, unknown>
  | unknown[];

export interface Operand {
  type?: string;
  id?: string;
  variableId?: string;
  constant?: number;
  mappingDefinitionName?: string;
  meteredUnit?: string;
  [key: string]: unknown;
}

export interface ExprContext {
  get(componentId: string): EngineValue;
  hasMeteredUnit(mappingDefinitionName: string, meteredUnit: string): boolean;
}

function isOperandObject(value: unknown): value is Operand {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Resolve one displayIf operand. Literals pass through unchanged. */
export function resolveOperand(operand: unknown, context: ExprContext): EngineValue {
  if (!isOperandObject(operand)) return operand as EngineValue;
  if (operand.constant !== undefined) return operand.constant;
  const id = operand.variableId ?? operand.id;
  if (operand.type === "component" || operand.variableId) {
    if (!id) throw new EngineError("displayIf component operand has no id", "BAD_EXPRESSION");
    return context.get(id);
  }
  if (operand.type === "meteredUnit") {
    // Handled by `exists`; a bare metered unit operand compares to nothing.
    return undefined;
  }
  if (id) return context.get(id);
  return operand as unknown as EngineValue;
}

function numeric(value: EngineValue): number | undefined {
  if (typeof value === "number") return Number.isFinite(value) ? value : undefined;
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : undefined;
  }
  return undefined;
}

function equalValues(left: EngineValue, right: EngineValue): boolean {
  if (left === right) return true;
  if (left === undefined || right === undefined) return left === right;
  const leftNumber = numeric(left);
  const rightNumber = numeric(right);
  if (leftNumber !== undefined && rightNumber !== undefined) return leftNumber === rightNumber;
  return String(left) === String(right);
}

function compare(
  operator: string,
  left: EngineValue,
  right: EngineValue
): boolean {
  if (operator === "==") return equalValues(left, right);
  if (operator === "!=") return !equalValues(left, right);
  // Live's ordering comparisons coerce (`s` in the bundle): a missing or
  // non-numeric operand becomes 0, and only when both sides are non-numeric
  // strings does it fall back to string comparison. That matters because a
  // definition may gate an early maths component on one declared later
  // (FSx for Lustre's `persistant_billed_storage_low` tests
  // `persistent_generated_4 <= 2400` before that subtraction runs, so live
  // sees 0 and rounds the storage up).
  const leftNumber = Number(left);
  const rightNumber = Number(right);
  const bothStrings = Number.isNaN(leftNumber) && Number.isNaN(rightNumber);
  const lhs: number | string = bothStrings
    ? String(left)
    : Number.isNaN(leftNumber)
      ? 0
      : leftNumber;
  const rhs: number | string = bothStrings
    ? String(right)
    : Number.isNaN(rightNumber)
      ? 0
      : rightNumber;
  if (typeof lhs === "string" && typeof rhs === "string") {
    if (operator === ">") return lhs > rhs;
    if (operator === ">=") return lhs >= rhs;
    if (operator === "<") return lhs < rhs;
    if (operator === "<=") return lhs <= rhs;
    return false;
  }
  const a = Number(lhs);
  const b = Number(rhs);
  if (operator === ">") return a > b;
  if (operator === ">=") return a >= b;
  if (operator === "<") return a < b;
  if (operator === "<=") return a <= b;
  return false;
}

/**
 * Evaluate a definition `displayIf` expression.
 *
 * Supported: ==, !=, >, >=, <, <=, and, or, not, exists, checkboxChecked,
 * checkboxNotChecked. Unknown operators fail closed instead of showing a card
 * the web app would hide.
 */
export function evaluateDisplayIf(expr: unknown, context: ExprContext): boolean {
  if (expr === undefined || expr === null) return true;
  if (typeof expr === "boolean") return expr;
  if (!isOperandObject(expr)) {
    throw new EngineError(`unsupported displayIf expression: ${JSON.stringify(expr)}`, "BAD_EXPRESSION");
  }

  if ("and" in expr) {
    const list = asArray(expr.and);
    return list.every((item) => evaluateDisplayIf(item, context));
  }
  if ("or" in expr) {
    const list = asArray(expr.or);
    return list.some((item) => evaluateDisplayIf(item, context));
  }
  if ("not" in expr) {
    return !evaluateDisplayIf(expr.not, context);
  }
  if ("exists" in expr) {
    const target = expr.exists;
    if (!isOperandObject(target)) return false;
    if (target.type === "meteredUnit") {
      if (!target.mappingDefinitionName || !target.meteredUnit) return false;
      return context.hasMeteredUnit(target.mappingDefinitionName, target.meteredUnit);
    }
    if (target.type === "component") {
      if (!target.id) return false;
      const value = context.get(target.id);
      return value !== undefined && value !== null && value !== "";
    }
    return false;
  }
  if ("checkboxChecked" in expr) {
    return Boolean(checkReferenced(expr.checkboxChecked, context));
  }
  if ("checkboxNotChecked" in expr) {
    return !checkReferenced(expr.checkboxNotChecked, context);
  }

  for (const operator of ["==", "!=", ">=", "<=", ">", "<"]) {
    if (operator in expr) {
      const pair = asArray(expr[operator]);
      if (pair.length < 2) return false;
      const left = resolveOperand(pair[0], context);
      const right = resolveOperand(pair[1], context);
      return compare(operator, left, right);
    }
  }

  throw new EngineError(
    `unsupported displayIf operator: ${Object.keys(expr).join(",")}`,
    "BAD_EXPRESSION"
  );
}

function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [value];
}

/**
 * `checkboxChecked`/`checkboxNotChecked` accept either a bare component id or
 * the declarative `{type:"component", id, template}` operand the Windows
 * workload definitions use (`analysis/bundle.js` 2983660).
 */
function checkReferenced(reference: unknown, context: ExprContext): EngineValue {
  const operand = isOperandObject(reference) ? reference : undefined;
  const id = operand ? (operand.id ?? operand.variableId) : reference;
  if (typeof id !== "string" || id === "") return undefined;
  return context.get(id);
}

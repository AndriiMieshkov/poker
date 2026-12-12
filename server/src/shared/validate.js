import { ValidationError } from './errors.ts';

/**
 * Tiny declarative validator. A schema maps field names to rule objects:
 *   { type: 'string', required: true, min: 3, max: 20, pattern: /.../, trim: true }
 *   { type: 'integer', min: 0 }
 * Returns a new object containing only declared fields; throws ValidationError with per-field messages.
 */
export function validate(schema, input) {
  if (input === null || typeof input !== 'object' || Array.isArray(input)) {
    throw new ValidationError('Request body must be a JSON object');
  }
  const errors = {};
  const output = {};

  for (const [field, rule] of Object.entries(schema)) {
    let value = input[field];
    if (rule.trim && typeof value === 'string') value = value.trim();
    if (value === undefined || value === null || value === '') {
      if (rule.required) errors[field] = 'is required';
      continue;
    }
    const error = checkRule(rule, value);
    if (error) errors[field] = error;
    else output[field] = rule.lowercase ? value.toLowerCase() : value;
  }

  if (Object.keys(errors).length) throw new ValidationError('Invalid input', errors);
  return output;
}

function checkRule(rule, value) {
  if (rule.type === 'string') {
    if (typeof value !== 'string') return 'must be a string';
    if (rule.min && value.length < rule.min) return `must be at least ${rule.min} characters`;
    if (rule.max && value.length > rule.max) return `must be at most ${rule.max} characters`;
    if (rule.pattern && !rule.pattern.test(value)) return rule.patternMessage ?? 'has an invalid format';
  }
  if (rule.type === 'integer') {
    if (!Number.isInteger(value)) return 'must be an integer';
    if (rule.min !== undefined && value < rule.min) return `must be >= ${rule.min}`;
    if (rule.max !== undefined && value > rule.max) return `must be <= ${rule.max}`;
  }
  if (rule.oneOf && !rule.oneOf.includes(value)) return `must be one of: ${rule.oneOf.join(', ')}`;
  return null;
}

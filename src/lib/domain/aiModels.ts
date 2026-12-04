// Facts about OpenRouter models the provider needs (pure, unit-tested in tests/unit/autoRead.test.ts).

/**
 * Models whose OpenRouter endpoints refuse `temperature` (with require_parameters they return "No endpoints found").
 * Claude Opus 5 and Sonnet 5 models: their supported parameters on OpenRouter's model list have no temperature
 * (checked 2026-12-04 for anthropic/claude-sonnet-5.5).
 */
export const rejectsTemperature = (model: string) => /^anthropic\/claude-(opus|sonnet)-5/.test(model);

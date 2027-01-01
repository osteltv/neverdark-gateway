/**
 * Cost estimation from the prices stored on a model.
 *
 * The gateway deliberately keeps no built-in price table. A model's prices come
 * from the provider's own catalogue when that provider publishes them, and
 * otherwise stay unknown until an operator sets them on the model. Spend is
 * therefore an estimate of the configured reference prices, never a guess made
 * from a table that could be months out of date.
 *
 * An unknown price is not a zero price: a model without prices is stored with
 * `priced = 0`, its requests are recorded as unpriced, and a key that carries a
 * budget refuses it with `402 unpriced_model`.
 */
export interface Price {
  input: number;
  output: number;
}

export function estimateCostUsd(price: Price, promptTokens: number, completionTokens: number): number {
  return (promptTokens / 1_000_000) * price.input + (completionTokens / 1_000_000) * price.output;
}

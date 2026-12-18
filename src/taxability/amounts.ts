/** What a separate tax charged as a fixed amount is charged per: a
 *  room-night, a day of a rental, a rental contract, an item sold. Its own
 *  module, so the API schema reads it without the rule loader. */
export const PER = ["night", "day", "rental", "item"] as const;
export type Per = (typeof PER)[number];

/** A separate tax charged as a fixed amount, in dollars per unit (Georgia's
 *  $5 a room-night), never folded into a percentage rate. */
export interface FlatAmount {
  amount: number;
  per: Per;
}

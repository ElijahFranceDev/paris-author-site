-- Additive, independent wholesale ledger; shares retail stock row locks.
CREATE TABLE IF NOT EXISTS pmf_trade_orders (
 order_id UUID PRIMARY KEY,
 partner_id UUID,
 status TEXT NOT NULL CHECK(status IN ('reserved','awaiting_payment','paid','shipped','delivered','released','review')),
 quote JSONB NOT NULL,
 expected_total_cents INTEGER NOT NULL CHECK(expected_total_cents > 0),
 square_order_id TEXT UNIQUE,
 square_link_id TEXT UNIQUE,
 square_url TEXT,
 payment_id TEXT UNIQUE,
 link_started_at TIMESTAMPTZ,
 tracking TEXT,
 created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
 updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
 paid_at TIMESTAMPTZ
);
CREATE TABLE IF NOT EXISTS pmf_trade_stock (
 order_id UUID NOT NULL REFERENCES pmf_trade_orders(order_id),
 product_id UUID NOT NULL REFERENCES pmf_inventory(product_id),
 quantity INTEGER NOT NULL CHECK(quantity BETWEEN 1 AND 10000),
 PRIMARY KEY(order_id,product_id)
);
CREATE INDEX IF NOT EXISTS pmf_trade_partner_idx ON pmf_trade_orders(partner_id);
CREATE INDEX IF NOT EXISTS pmf_trade_status_idx ON pmf_trade_orders(status);

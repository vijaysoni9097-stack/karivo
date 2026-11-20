CREATE TABLE expenses (
    id TEXT PRIMARY KEY,
    request_id TEXT NOT NULL UNIQUE,
    date TEXT NOT NULL,
    category TEXT NOT NULL,
    amount INTEGER NOT NULL CHECK(amount>0 AND amount<=1000000000000000),
    mode TEXT NOT NULL CHECK(mode IN ('cash','bank','upi','card','other')),
    payee TEXT NOT NULL,
    note TEXT NOT NULL,
    created_at TEXT NOT NULL,
    cancelled_at TEXT,
    cancellation_reason TEXT NOT NULL DEFAULT '',
    CHECK((cancelled_at IS NULL AND cancellation_reason='') OR (cancelled_at IS NOT NULL AND length(cancellation_reason)>0))
);
CREATE INDEX expenses_date ON expenses(date);
PRAGMA user_version=5;

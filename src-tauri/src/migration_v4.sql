CREATE TABLE cash_opening (
    id INTEGER PRIMARY KEY CHECK(id=1),
    amount INTEGER NOT NULL CHECK(amount>=0),
    date TEXT NOT NULL,
    created_at TEXT NOT NULL
);
PRAGMA user_version=4;

-- Generic daily gas nomination & delivery table
-- Works for any buyer/plant (PLN Duri, etc.)
CREATE TABLE IF NOT EXISTS daily_gas_reports (
    id INTEGER PRIMARY KEY AUTOINCREMENT,

    -- Buyer / Plant identification
    buyer_name TEXT NOT NULL,

    -- Report date
    report_date TEXT NOT NULL,

    -- Daily Nomination (scheduled / requested)
    nomination_volume_mmscfd REAL,
    nomination_energy_mmbtu_per_day REAL,

    -- Supplier Availability (CPGL side)
    supplier_availability_mmbtu_per_day REAL,

    -- Actual Delivery / Receipt (total sale)
    delivery_volume_mmscfd REAL,
    delivery_energy_mmbtu_per_day REAL,

    -- Quality / Calorific Value
    ghv_btu_per_scf REAL,

    -- Linepack / Inventory
    linepack_energy_bbtu REAL,

    -- Report metadata
    report_month TEXT NOT NULL,
    report_year INTEGER,
    source_file TEXT NOT NULL,
    email_subject TEXT,
    email_received_at TEXT,

    -- Audit
    created_at TEXT DEFAULT CURRENT_TIMESTAMP,

    -- Prevent duplicate entries per buyer per date per month
    UNIQUE(buyer_name, report_date, report_month)
);

-- Indexes for fast lookups
CREATE INDEX IF NOT EXISTS idx_gas_buyer ON daily_gas_reports(buyer_name);
CREATE INDEX IF NOT EXISTS idx_gas_month ON daily_gas_reports(report_month);
CREATE INDEX IF NOT EXISTS idx_gas_date ON daily_gas_reports(report_date);
CREATE INDEX IF NOT EXISTS idx_gas_year ON daily_gas_reports(report_year);

-- Monthly summary view
CREATE VIEW IF NOT EXISTS monthly_gas_summary AS
SELECT
    buyer_name,
    report_month,
    report_year,
    COUNT(*) AS days_reported,
    ROUND(SUM(nomination_energy_mmbtu_per_day), 2) AS total_nomination_mmbtu,
    ROUND(SUM(delivery_energy_mmbtu_per_day), 2) AS total_delivery_mmbtu,
    ROUND(SUM(delivery_volume_mmscfd), 2) AS total_delivery_mmscf,
    ROUND(AVG(ghv_btu_per_scf), 2) AS avg_ghv
FROM daily_gas_reports
WHERE report_date IS NOT NULL
GROUP BY buyer_name, report_year, report_month;

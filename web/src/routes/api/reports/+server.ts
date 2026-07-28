import type { RequestHandler } from './$types';
import { jsonResponse } from '$lib/api-json';
import {
	sqlValueColumn,
	valueLabel,
	type FlowType,
	type UnitType
} from '$lib/report-metrics';

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

function parseParam(url: URL, key: string): string | null {
	const v = url.searchParams.get(key);
	return v?.trim() || null;
}

function isValidFlow(v: string | null): v is FlowType {
	return v === 'nomination' || v === 'actual';
}

function isValidUnit(v: string | null): v is UnitType {
	return v === 'volume' || v === 'mmbtu';
}

export const GET: RequestHandler = async ({ url, platform }) => {
	const db = platform?.env?.DB;
	if (!db) {
		return jsonResponse({ success: false, error: 'Database not configured' }, 503);
	}

	const buyer = parseParam(url, 'buyer');
	const flow = parseParam(url, 'flow');
	const unit = parseParam(url, 'unit');
	const from = parseParam(url, 'from');
	const to = parseParam(url, 'to');

	if (!buyer) {
		return jsonResponse({ success: false, error: 'buyer is required' }, 400);
	}
	if (!isValidFlow(flow)) {
		return jsonResponse({ success: false, error: 'flow must be nomination or actual' }, 400);
	}
	if (!isValidUnit(unit)) {
		return jsonResponse({ success: false, error: 'unit must be volume or mmbtu' }, 400);
	}
	if (!from || !to || !ISO_DATE.test(from) || !ISO_DATE.test(to)) {
		return jsonResponse({ success: false, error: 'from and to must be YYYY-MM-DD' }, 400);
	}
	if (from > to) {
		return jsonResponse({ success: false, error: 'from must be on or before to' }, 400);
	}

	const column = sqlValueColumn(flow, unit);
	// Whitelist column name (derived from enums only)
	const allowed = new Set([
		'nomination_volume_mmscfd',
		'nomination_energy_mmbtu_per_day',
		'delivery_volume_mmscfd',
		'delivery_energy_mmbtu_per_day'
	]);
	if (!allowed.has(column)) {
		return jsonResponse({ success: false, error: 'Invalid metric' }, 400);
	}

	try {
		// If the same calendar day exists in multiple report_month uploads, keep the newest row.
		const sql = `
      SELECT d.report_date AS reportDate, d.${column} AS value
      FROM daily_gas_reports d
      INNER JOIN (
        SELECT report_date, MAX(created_at) AS max_created
        FROM daily_gas_reports
        WHERE buyer_name = ? AND report_date >= ? AND report_date <= ?
        GROUP BY report_date
      ) latest
        ON d.report_date = latest.report_date
       AND d.created_at = latest.max_created
      WHERE d.buyer_name = ?
        AND d.report_date >= ?
        AND d.report_date <= ?
      ORDER BY d.report_date ASC
    `;

		const result = await db
			.prepare(sql)
			.bind(buyer, from, to, buyer, from, to)
			.all<{ reportDate: string; value: number | null }>();

		const rows = (result.results ?? []).map((r) => ({
			date: r.reportDate,
			value: r.value
		}));

		return jsonResponse({
			success: true,
			buyer,
			flow,
			unit,
			from,
			to,
			label: valueLabel(flow, unit),
			rows
		});
	} catch (err: unknown) {
		const message = err instanceof Error ? err.message : 'Query failed';
		return jsonResponse({ success: false, error: message }, 500);
	}
};

import type { RequestHandler } from './$types';
import { jsonResponse } from '$lib/api-json';

export const GET: RequestHandler = async ({ platform }) => {
	const db = platform?.env?.DB;
	if (!db) {
		return jsonResponse({ success: false, error: 'Database not configured' }, 503);
	}

	try {
		const result = await db
			.prepare(
				`SELECT DISTINCT buyer_name AS name
         FROM daily_gas_reports
         ORDER BY buyer_name COLLATE NOCASE ASC`
			)
			.all<{ name: string }>();

		return jsonResponse({
			success: true,
			buyers: (result.results ?? []).map((r) => r.name)
		});
	} catch (err: unknown) {
		const message = err instanceof Error ? err.message : 'Query failed';
		return jsonResponse({ success: false, error: message }, 500);
	}
};

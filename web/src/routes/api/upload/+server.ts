import type { RequestHandler } from './$types';
import { jsonResponse } from '$lib/api-json';

const PROCESSOR_URL = 'https://excel-to-d1-worker.marendra.workers.dev';

export const POST: RequestHandler = async ({ request }) => {
	try {
		const formData = await request.formData();
		const file = formData.get('file');
		if (!(file instanceof File)) {
			return jsonResponse({ success: false, error: 'Missing file' }, 400);
		}

		// Build upstream form-data
		const upstream = new FormData();
		upstream.append('file', file);

		const buyerName = formData.get('buyerName');
		if (typeof buyerName === 'string' && buyerName.trim()) {
			upstream.append('buyerName', buyerName.trim());
		}

		const reportMonth = formData.get('reportMonth');
		if (typeof reportMonth === 'string' && reportMonth.trim()) {
			upstream.append('reportMonth', reportMonth.trim());
		}

		const overwrite = formData.get('overwrite');
		if (overwrite === 'true') {
			upstream.append('overwrite', 'true');
		}

		const res = await fetch(PROCESSOR_URL, {
			method: 'POST',
			body: upstream
		});

		const data = await res.json();
		return jsonResponse(data, res.status);
	} catch (err: any) {
		return jsonResponse({ success: false, error: err.message || 'Internal error' }, 500);
	}
};

export type FlowType = 'nomination' | 'actual';
export type UnitType = 'volume' | 'mmbtu';

export const FLOW_OPTIONS: { value: FlowType; label: string }[] = [
	{ value: 'nomination', label: 'Nomination' },
	{ value: 'actual', label: 'Actual flow' }
];

export const UNIT_OPTIONS: { value: UnitType; label: string }[] = [
	{ value: 'volume', label: 'Volume (MMSCF/d)' },
	{ value: 'mmbtu', label: 'Energy (MMBTU/d)' }
];

export function sqlValueColumn(flow: FlowType, unit: UnitType): string {
	if (flow === 'nomination' && unit === 'volume') return 'nomination_volume_mmscfd';
	if (flow === 'nomination' && unit === 'mmbtu') return 'nomination_energy_mmbtu_per_day';
	if (flow === 'actual' && unit === 'volume') return 'delivery_volume_mmscfd';
	return 'delivery_energy_mmbtu_per_day';
}

export function valueLabel(flow: FlowType, unit: UnitType): string {
	const flowLabel = flow === 'nomination' ? 'Nomination' : 'Actual';
	const unitLabel = unit === 'volume' ? 'MMSCF/d' : 'MMBTU/d';
	return `${flowLabel} (${unitLabel})`;
}

export function formatValue(value: number | null): string {
	if (value === null || value === undefined) return '—';
	return value.toLocaleString('en-US', { maximumFractionDigits: 4 });
}

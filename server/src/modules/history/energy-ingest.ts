import type { PoolClient } from 'pg';
import { energyDecision,energyEventKey,type EnergyTiming } from './energy-policy.js';

/** Caller holds the device row lock. Ledger, baseline and aggregate commit together. */
export async function persistEnergyReading(client: Pick<PoolClient,'query'>,stored: Record<string,any>,counter: number,wh: number|undefined,timing: EnergyTiming) {
  const decision=energyDecision(stored,counter,timing);
  const inserted=await client.query(`INSERT INTO energy_readings(device_id,event_key,measured_at,received_at,counter_kwh,interval_start_at,interval_end_at,delta_kwh,allocated_kwh,unallocated_kwh,quality)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) ON CONFLICT(device_id,event_key) DO NOTHING RETURNING id`,
    [stored.id,energyEventKey(timing,decision.counter),timing.measuredAt,timing.receivedAt,decision.counter,decision.startAt,decision.endAt,decision.delta,decision.allocatedKwh,decision.unallocatedKwh,decision.reason]);
  if(!inserted.rowCount||!decision.accepted)return null;
  await client.query(`INSERT INTO energy_usage(device_id,day,kwh,samples,first_report_at,last_report_at,timestamped_samples,unallocated_kwh,gaps,allocated_samples,quality_flags)
    VALUES($1,($2::timestamptz AT TIME ZONE 'Asia/Kolkata')::date,$3,1,$4,$4,$5,$6,$7,$8,$9::jsonb)
    ON CONFLICT(device_id,day) DO UPDATE SET kwh=energy_usage.kwh+EXCLUDED.kwh,samples=energy_usage.samples+1,
      first_report_at=LEAST(energy_usage.first_report_at,EXCLUDED.first_report_at),last_report_at=GREATEST(energy_usage.last_report_at,EXCLUDED.last_report_at),
      timestamped_samples=energy_usage.timestamped_samples+EXCLUDED.timestamped_samples,unallocated_kwh=energy_usage.unallocated_kwh+EXCLUDED.unallocated_kwh,
      gaps=energy_usage.gaps+EXCLUDED.gaps,allocated_samples=energy_usage.allocated_samples+EXCLUDED.allocated_samples,
      quality_flags=COALESCE((SELECT jsonb_agg(DISTINCT value) FROM jsonb_array_elements(energy_usage.quality_flags||EXCLUDED.quality_flags)),'[]'::jsonb)`,
    [stored.id,timing.at,decision.allocatedKwh,timing.receivedAt,timing.measuredAt?1:0,decision.unallocatedKwh,decision.gaps,decision.allocatedSamples,JSON.stringify(decision.reason==='measured_interval'?[]:[decision.reason])]);
  const fields={energy_kwh:decision.counter,...(wh!==undefined?{energy_wh:wh}:{}),energy_reported_at:timing.receivedAt,energy_measured_at:timing.measuredAt,
    energy_time_verified:!!timing.measuredAt&&!timing.futureClock,energy_quality:decision.reason};
  await client.query(`UPDATE devices SET energy_kwh=$2,energy_wh=COALESCE($3,energy_wh),energy_reported_at=$4,energy_measured_at=$5,
    energy_time_verified=$6,energy_quality=$7,energy_counter_baseline=$8,energy_counter_at=$9,energy_counter_time_verified=$10,
    energy_counter_discontinuous=$11,energy_chronology_at=$12,energy_data=COALESCE(energy_data,'{}'::jsonb)||$13::jsonb,updated_at=clock_timestamp() WHERE id=$1`,
    [stored.id,decision.counter,wh??null,timing.receivedAt,timing.measuredAt,fields.energy_time_verified,decision.reason,decision.baseline,decision.baselineAt,decision.baselineVerified,decision.discontinuous,timing.at,JSON.stringify({energy_kwh:decision.counter,...(wh!==undefined?{energy_wh:wh}:{})})]);
  return fields;
}

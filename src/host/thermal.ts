import fs from 'node:fs/promises';
import path from 'node:path';

export interface ThermalReading {
  zone: string;
  type: string;
  celsius: number;
}

export async function readHostThermals(thermalDir: string = '/host/thermal'): Promise<ThermalReading[]> {
  try {
    const entries = await fs.readdir(thermalDir, { withFileTypes: true });
    const readings: ThermalReading[] = [];

    for (const entry of entries) {
      if (!entry.name.startsWith('thermal_zone')) continue;
      const zonePath = path.join(thermalDir, entry.name);
      try {
        const tempRaw = await fs.readFile(path.join(zonePath, 'temp'), 'utf8');
        const milli = Number(tempRaw.trim());
        if (!Number.isFinite(milli) || milli <= 0) continue;
        let type = entry.name;
        try {
          type = (await fs.readFile(path.join(zonePath, 'type'), 'utf8')).trim() || entry.name;
        } catch {
          // ignore missing type
        }
        readings.push({
          zone: entry.name,
          type,
          celsius: milli > 1000 ? milli / 1000 : milli,
        });
      } catch {
        // ignore unreadable zone
      }
    }

    return readings;
  } catch {
    return [];
  }
}

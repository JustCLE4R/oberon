import { z } from 'zod';

export const dockerVersionSchema = z.object({
  Version: z.string(),
  ApiVersion: z.string(),
});

export type DockerVersion = z.infer<typeof dockerVersionSchema>;

export const dockerContainerSummarySchema = z.object({
  Id: z.string(),
  Names: z.array(z.string()).default([]),
  Image: z.string().default(''),
  ImageID: z.string().default(''),
  Created: z.number().default(0),
  State: z.string().default('unknown'),
  Status: z.string().default(''),
});

export type DockerContainerSummary = z.infer<typeof dockerContainerSummarySchema>;

// Intentionally omits Env, Mounts, NetworkSettings, Ports so secrets/internal IPs never leave the Docker boundary
export const dockerContainerInspectSchema = z.object({
  Id: z.string(),
  Name: z.string(),
  Image: z.string().default(''),
  RestartCount: z.number().default(0),
  Config: z
    .object({
      Image: z.string().optional(),
      Tty: z.boolean().optional(),
    })
    .optional(),
  State: z.object({
    Status: z.string(),
    Running: z.boolean(),
    Paused: z.boolean().optional(),
    Restarting: z.boolean().optional(),
    OOMKilled: z.boolean().optional(),
    Dead: z.boolean().optional(),
    ExitCode: z.number().optional(),
    StartedAt: z.string().optional(),
    FinishedAt: z.string().optional(),
    Health: z
      .object({
        Status: z.string(),
      })
      .optional(),
  }),
  HostConfig: z
    .object({
      Memory: z.number().optional(),
    })
    .optional(),
});

export type DockerContainerInspect = z.infer<typeof dockerContainerInspectSchema>;

export const dockerStatsSchema = z.object({
  name: z.string().optional(),
  cpu_stats: z
    .object({
      cpu_usage: z.object({
        total_usage: z.number().default(0),
      }),
      system_cpu_usage: z.number().optional(),
      online_cpus: z.number().optional(),
    })
    .optional(),
  precpu_stats: z
    .object({
      cpu_usage: z
        .object({
          total_usage: z.number().default(0),
        })
        .optional(),
      system_cpu_usage: z.number().optional(),
    })
    .optional(),
  memory_stats: z
    .object({
      usage: z.number().optional(),
      limit: z.number().optional(),
      stats: z
        .object({
          cache: z.number().optional(),
          inactive_file: z.number().optional(),
        })
        .optional(),
    })
    .optional(),
  networks: z
    .record(
      z.object({
        rx_bytes: z.number().default(0),
        tx_bytes: z.number().default(0),
      }),
    )
    .optional(),
  blkio_stats: z
    .object({
      io_service_bytes_recursive: z
        .array(
          z.object({
            op: z.string(),
            value: z.number(),
          }),
        )
        .nullable()
        .optional(),
    })
    .optional(),
});

export type DockerStatsRaw = z.infer<typeof dockerStatsSchema>;

export interface ParsedContainerStats {
  cpuPercent: number;
  memoryUsedBytes: number;
  memoryLimitBytes: number;
  memoryPercent: number;
  netRxBytes: number;
  netTxBytes: number;
  blockReadBytes: number;
  blockWriteBytes: number;
}

export function parseContainerStats(raw: DockerStatsRaw): ParsedContainerStats {
  const cpuDelta =
    (raw.cpu_stats?.cpu_usage.total_usage ?? 0) -
    (raw.precpu_stats?.cpu_usage?.total_usage ?? 0);
  const sysDelta =
    (raw.cpu_stats?.system_cpu_usage ?? 0) - (raw.precpu_stats?.system_cpu_usage ?? 0);
  const onlineCpus = raw.cpu_stats?.online_cpus ?? 1;
  const cpuPercent =
    sysDelta > 0 && cpuDelta > 0 ? (cpuDelta / sysDelta) * onlineCpus * 100 : 0;

  const rawMemUsage = raw.memory_stats?.usage ?? 0;
  const cache =
    raw.memory_stats?.stats?.inactive_file ?? raw.memory_stats?.stats?.cache ?? 0;
  const memoryUsedBytes = Math.max(0, rawMemUsage - cache);
  const memoryLimitBytes = raw.memory_stats?.limit ?? 0;
  const memoryPercent =
    memoryLimitBytes > 0 ? (memoryUsedBytes / memoryLimitBytes) * 100 : 0;

  let netRxBytes = 0;
  let netTxBytes = 0;
  if (raw.networks) {
    for (const iface of Object.values(raw.networks)) {
      netRxBytes += iface.rx_bytes;
      netTxBytes += iface.tx_bytes;
    }
  }

  let blockReadBytes = 0;
  let blockWriteBytes = 0;
  for (const entry of raw.blkio_stats?.io_service_bytes_recursive ?? []) {
    const op = entry.op.toLowerCase();
    if (op === 'read') blockReadBytes += entry.value;
    if (op === 'write') blockWriteBytes += entry.value;
  }

  return {
    cpuPercent,
    memoryUsedBytes,
    memoryLimitBytes,
    memoryPercent,
    netRxBytes,
    netTxBytes,
    blockReadBytes,
    blockWriteBytes,
  };
}

export const dockerEventSchema = z.object({
  Type: z.string().optional(),
  Action: z.string().default(''),
  status: z.string().optional(),
  id: z.string().optional(),
  time: z.number().default(0),
  timeNano: z.number().optional(),
  Actor: z
    .object({
      ID: z.string().optional(),
      Attributes: z.record(z.string()).optional(),
    })
    .optional(),
});

export type DockerEvent = z.infer<typeof dockerEventSchema>;

export const dockerSystemDfSchema = z.object({
  LayersSize: z.number().optional().default(0),
  Images: z
    .array(
      z.object({
        Id: z.string().optional(),
        Size: z.number().default(0),
        Containers: z.number().default(0),
      }),
    )
    .nullable()
    .optional(),
  Containers: z
    .array(
      z.object({
        Id: z.string().optional(),
        SizeRw: z.number().optional().default(0),
      }),
    )
    .nullable()
    .optional(),
  Volumes: z
    .array(
      z.object({
        Name: z.string().optional(),
        UsageData: z
          .object({
            Size: z.number().default(0),
            RefCount: z.number().default(0),
          })
          .optional(),
      }),
    )
    .nullable()
    .optional(),
  BuildCache: z
    .array(
      z.object({
        Size: z.number().default(0),
        InUse: z.boolean().optional().default(false),
      }),
    )
    .nullable()
    .optional(),
});

export type DockerSystemDf = z.infer<typeof dockerSystemDfSchema>;

export const dockerPruneResultSchema = z.object({
  SpaceReclaimed: z.number().default(0),
  ImagesDeleted: z.array(z.unknown()).nullable().optional(),
  CachesDeleted: z.array(z.string()).nullable().optional(),
});

export type DockerPruneResult = z.infer<typeof dockerPruneResultSchema>;

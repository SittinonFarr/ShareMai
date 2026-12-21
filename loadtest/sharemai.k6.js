import { check, sleep } from 'k6';
import exec from 'k6/execution';
import http from 'k6/http';
import { Counter, Trend } from 'k6/metrics';

const BASE_URL = (__ENV.BASE_URL || 'http://localhost:3000')
  .replace(/\/+$/, '')
  .replace(/\/api$/, '');

const parsedSpikeVus = Number.parseInt(__ENV.SPIKE_MAX_VUS || '30', 10);
const SPIKE_MAX_VUS = Number.isFinite(parsedSpikeVus)
  ? Math.min(100, Math.max(5, parsedSpikeVus))
  : 30;

// Fixed counts keep setup + scenario traffic within backend @Throttle limits:
// POST /api/folders: 5/min/IP (2 in setup + 3 in race_condition = 5)
// POST /api/folders/:name/verify: 10/min/IP (2 in setup + 6 in concurrent_downloads = 8)
const RACE_VUS = 3;
const DOWNLOAD_VUS = 6;
const FOLDER_TTL_MINUTES = '2';

const raceCreated201 = new Counter('race_created_201');
const raceConflict409 = new Counter('race_conflict_409');
const raceUnexpected = new Counter('race_unexpected');
const isolationRejections = new Counter('isolation_rejections');
const isolationFailures = new Counter('isolation_failures');
const downloadSuccess = new Counter('download_success');
const downloadFailures = new Counter('download_failures');
const spike200Ok = new Counter('spike_200_ok');
const spike429Throttled = new Counter('spike_429_throttled');
const spikeServerErrors = new Counter('spike_server_errors');
const spikeDuration = new Trend('spike_duration', true);

const LOCALHOST_ORIGIN_RE = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?($|\/)/i;
const LOCAL_DOWNLOAD_URL_RE =
  /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?(\/api\/files\/local-download\?.*)$/i;

export const options = {
  scenarios: {
    race_condition: {
      executor: 'per-vu-iterations',
      vus: RACE_VUS,
      iterations: 1,
      startTime: '0s',
      exec: 'raceConditionScenario',
    },
    multiuser_isolation: {
      executor: 'per-vu-iterations',
      vus: 2,
      iterations: 1,
      startTime: '4s',
      exec: 'multiuserIsolationScenario',
    },
    concurrent_downloads: {
      executor: 'per-vu-iterations',
      vus: DOWNLOAD_VUS,
      iterations: 1,
      startTime: '8s',
      exec: 'concurrentDownloadsScenario',
    },
    autoscaling_spike: {
      executor: 'ramping-vus',
      startTime: '14s',
      gracefulRampDown: '5s',
      exec: 'autoscalingSpikeScenario',
      stages: [
        { duration: '5s', target: Math.max(10, Math.floor(SPIKE_MAX_VUS / 2)) },
        { duration: '15s', target: SPIKE_MAX_VUS },
        { duration: '5s', target: 0 },
      ],
    },
  },
  thresholds: {
    race_created_201: ['count==1'],
    race_conflict_409: ['count==2'],
    race_unexpected: ['count==0'],
    isolation_rejections: ['count==6'],
    isolation_failures: ['count==0'],
    download_success: ['count==6'],
    download_failures: ['count==0'],
    spike_server_errors: ['count==0'],
    checks: ['rate==1.0'],
    'http_req_failed{scenario:race_condition}': ['rate==0'],
    'http_req_failed{scenario:multiuser_isolation}': ['rate==0'],
    'http_req_failed{scenario:concurrent_downloads}': ['rate==0'],
    'http_req_failed{scenario:autoscaling_spike}': ['rate==0'],
  },
};

function getHeader(headers, targetName) {
  if (!headers) {
    return undefined;
  }
  const needle = targetName.toLowerCase();
  const keys = Object.keys(headers);
  for (let i = 0; i < keys.length; i += 1) {
    if (keys[i].toLowerCase() === needle) {
      return headers[keys[i]];
    }
  }
  return undefined;
}

function resolveDownloadUrl(downloadUrl, baseUrl) {
  if (LOCALHOST_ORIGIN_RE.test(baseUrl)) {
    return downloadUrl;
  }
  const match = LOCAL_DOWNLOAD_URL_RE.exec(downloadUrl);
  if (match) {
    return `${baseUrl}${match[3]}`;
  }
  return downloadUrl;
}

function safeJson(res) {
  try {
    return res.json();
  } catch {
    return null;
  }
}

function createFolder(name, password, filename, content, expectedStatuses) {
  return http.post(
    `${BASE_URL}/api/folders`,
    {
      name,
      password,
      ttlMinutes: FOLDER_TTL_MINUTES,
      files: http.file(content, filename, 'text/plain'),
    },
    {
      responseCallback: http.expectedStatuses(...expectedStatuses),
    },
  );
}

function verifyFolder(name, password) {
  return http.post(
    `${BASE_URL}/api/folders/${encodeURIComponent(name)}/verify`,
    JSON.stringify({ password }),
    {
      headers: { 'Content-Type': 'application/json' },
    },
  );
}

function buildRunId() {
  const randomPart = Math.random().toString(36).slice(2, 8);
  return `${Date.now().toString(36)}-${randomPart}`;
}

function provisionUserFolder(label, name, password, filename, expectedBody) {
  const createRes = createFolder(name, password, filename, expectedBody, [201]);
  if (createRes.status !== 201) {
    const hint =
      createRes.status === 429
        ? ' (rate limited: wait 60s before re-running against the same IP/instance)'
        : '';
    throw new Error(
      `setup: failed to create ${label} folder "${name}" — HTTP ${createRes.status}: ${createRes.body}${hint}`,
    );
  }

  const verifyRes = verifyFolder(name, password);
  if (verifyRes.status !== 200) {
    throw new Error(
      `setup: failed to verify ${label} folder "${name}" — HTTP ${verifyRes.status}: ${verifyRes.body}`,
    );
  }
  const verifyBody = safeJson(verifyRes);
  if (!verifyBody || !verifyBody.accessToken) {
    throw new Error(`setup: missing accessToken for ${label} folder "${name}"`);
  }

  const filesRes = http.get(
    `${BASE_URL}/api/folders/${encodeURIComponent(name)}/files`,
    {
      headers: { Authorization: `Bearer ${verifyBody.accessToken}` },
    },
  );
  if (filesRes.status !== 200) {
    throw new Error(
      `setup: failed to list files for ${label} folder "${name}" — HTTP ${filesRes.status}: ${filesRes.body}`,
    );
  }
  const filesBody = safeJson(filesRes);
  const firstFile = filesBody && filesBody.files && filesBody.files[0];
  if (!firstFile || !firstFile.id) {
    throw new Error(`setup: missing file id for ${label} folder "${name}"`);
  }

  return {
    name,
    password,
    token: verifyBody.accessToken,
    fileId: firstFile.id,
    filename,
    expectedBody,
  };
}

export function setup() {
  const healthRes = http.get(`${BASE_URL}/api/health`);
  if (healthRes.status !== 200) {
    throw new Error(
      `setup: health check failed at ${BASE_URL}/api/health — HTTP ${healthRes.status}: ${healthRes.body}`,
    );
  }

  const runId = buildRunId();
  const raceFolderName = `k6-race-${runId}`;

  const userA = provisionUserFolder(
    'userA',
    `k6-user-a-${runId}`,
    'UserAPass123!',
    'user-a.txt',
    `ShareMai User A payload ${runId}`,
  );
  const userB = provisionUserFolder(
    'userB',
    `k6-user-b-${runId}`,
    'UserBPass123!',
    'user-b.txt',
    `ShareMai User B payload ${runId}`,
  );

  return {
    runId,
    raceFolderName,
    userA,
    userB,
  };
}

export function raceConditionScenario(data) {
  raceCreated201.add(0);
  raceConflict409.add(0);
  raceUnexpected.add(0);

  const res = createFolder(
    data.raceFolderName,
    'RacePass123!',
    'race.txt',
    `ShareMai race payload ${data.runId}`,
    [201, 409],
  );

  if (res.status === 201) {
    raceCreated201.add(1);
    const body = safeJson(res);
    check(body, {
      'race 201 returns valid folder payload': (b) =>
        b !== null &&
        b.folderName === data.raceFolderName &&
        b.ttlMinutes === 2 &&
        b.fileCount === 1,
    });
  } else if (res.status === 409) {
    raceConflict409.add(1);
    check(res, {
      'race duplicate returns 409 Conflict': (r) => r.status === 409,
    });
  } else {
    raceUnexpected.add(1);
    check(res, {
      'race request returned 201 or 409': (r) =>
        r.status === 201 || r.status === 409,
    });
  }
}

export function multiuserIsolationScenario(data) {
  isolationFailures.add(0);

  const isUserA = exec.scenario.iterationInTest % 2 === 0;
  const own = isUserA ? data.userA : data.userB;
  const other = isUserA ? data.userB : data.userA;
  const ownHeaders = { Authorization: `Bearer ${own.token}` };

  const ownRes = http.get(
    `${BASE_URL}/api/folders/${encodeURIComponent(own.name)}/files`,
    { headers: ownHeaders },
  );
  const ownBody = safeJson(ownRes);
  check(ownRes, {
    'isolation: user can list own folder files': (r) =>
      r.status === 200 &&
      ownBody !== null &&
      Array.isArray(ownBody.files) &&
      ownBody.files.some((f) => f.id === own.fileId),
  });

  const crossFilesRes = http.get(
    `${BASE_URL}/api/folders/${encodeURIComponent(other.name)}/files`,
    {
      headers: ownHeaders,
      responseCallback: http.expectedStatuses(401, 403),
    },
  );
  const crossFilesOk = check(crossFilesRes, {
    'isolation: cross-folder files returns 401/403': (r) =>
      r.status === 401 || r.status === 403,
  });
  if (crossFilesOk) {
    isolationRejections.add(1);
  } else {
    isolationFailures.add(1);
  }

  const crossDownloadRes = http.get(
    `${BASE_URL}/api/folders/${encodeURIComponent(other.name)}/files/${encodeURIComponent(other.fileId)}/download`,
    {
      headers: ownHeaders,
      responseCallback: http.expectedStatuses(401, 403),
    },
  );
  const crossDownloadOk = check(crossDownloadRes, {
    'isolation: cross-folder download returns 401/403': (r) =>
      r.status === 401 || r.status === 403,
  });
  if (crossDownloadOk) {
    isolationRejections.add(1);
  } else {
    isolationFailures.add(1);
  }

  const unauthRes = http.get(
    `${BASE_URL}/api/folders/${encodeURIComponent(other.name)}/files`,
    {
      responseCallback: http.expectedStatuses(401),
    },
  );
  const unauthOk = check(unauthRes, {
    'isolation: unauthenticated files request returns 401': (r) =>
      r.status === 401,
  });
  if (unauthOk) {
    isolationRejections.add(1);
  } else {
    isolationFailures.add(1);
  }
}

export function concurrentDownloadsScenario(data) {
  downloadFailures.add(0);

  const target =
    exec.scenario.iterationInTest % 2 === 0 ? data.userA : data.userB;

  const verifyRes = verifyFolder(target.name, target.password);
  const verifyBody = safeJson(verifyRes);
  const verifyOk = check(verifyRes, {
    'download: unlock folder returns 200 and accessToken': (r) =>
      r.status === 200 && verifyBody !== null && Boolean(verifyBody.accessToken),
  });
  if (!verifyOk) {
    downloadFailures.add(1);
    return;
  }

  const metaRes = http.get(
    `${BASE_URL}/api/folders/${encodeURIComponent(target.name)}/files/${encodeURIComponent(target.fileId)}/download`,
    {
      headers: { Authorization: `Bearer ${verifyBody.accessToken}` },
    },
  );
  const metaBody = safeJson(metaRes);
  const metaOk = check(metaRes, {
    'download: signed URL returns 200 and 60s expiry': (r) =>
      r.status === 200 &&
      metaBody !== null &&
      typeof metaBody.downloadUrl === 'string' &&
      metaBody.downloadUrl.length > 0 &&
      metaBody.expiresInSeconds === 60,
  });
  if (!metaOk) {
    downloadFailures.add(1);
    return;
  }

  const resolvedUrl = resolveDownloadUrl(metaBody.downloadUrl, BASE_URL);
  const fileRes = http.get(resolvedUrl);
  const contentDisposition = getHeader(fileRes.headers, 'content-disposition') || '';
  const contentTypeOptions =
    getHeader(fileRes.headers, 'x-content-type-options') || '';
  const isLocalDownload = resolvedUrl.includes('/api/files/local-download');

  const fileChecks = {
    'download: payload returns 200': (r) => r.status === 200,
    'download: Content-Disposition is attachment with filename': () =>
      contentDisposition.toLowerCase().includes('attachment') &&
      contentDisposition.includes(target.filename),
    'download: payload body matches uploaded content': (r) =>
      r.body === target.expectedBody,
  };
  if (isLocalDownload) {
    fileChecks['download: local endpoint sets X-Content-Type-Options nosniff'] =
      () => contentTypeOptions.toLowerCase() === 'nosniff';
  }

  const fileOk = check(fileRes, fileChecks);
  if (fileOk) {
    downloadSuccess.add(1);
  } else {
    downloadFailures.add(1);
  }
}

export function autoscalingSpikeScenario(data) {
  spike200Ok.add(0);
  spike429Throttled.add(0);
  spikeServerErrors.add(0);

  const hitFiles = exec.scenario.iterationInTest % 2 === 0;
  const res = hitFiles
    ? http.get(
        `${BASE_URL}/api/folders/${encodeURIComponent(data.userA.name)}/files`,
        {
          headers: { Authorization: `Bearer ${data.userA.token}` },
          responseCallback: http.expectedStatuses(200, 429),
        },
      )
    : http.get(
        `${BASE_URL}/api/folders/${encodeURIComponent(data.userB.name)}/exists`,
        {
          responseCallback: http.expectedStatuses(200, 429),
        },
      );

  spikeDuration.add(res.timings.duration);

  if (res.status === 200) {
    spike200Ok.add(1);
  } else if (res.status === 429) {
    spike429Throttled.add(1);
  } else {
    spikeServerErrors.add(1);
  }

  check(res, {
    'spike: response is 200 or 429 (no 5xx)': (r) =>
      r.status === 200 || r.status === 429,
  });

  sleep(0.1);
}

function getCount(metrics, name) {
  return (metrics[name] && metrics[name].values && metrics[name].values.count) || 0;
}

function getRate(metrics, name) {
  return (metrics[name] && metrics[name].values && metrics[name].values.rate) || 0;
}

function getP95(metrics, name) {
  const val =
    metrics[name] && metrics[name].values && metrics[name].values['p(95)'];
  return typeof val === 'number' ? `${val.toFixed(1)} ms` : 'n/a';
}

function allThresholdsPass(metrics) {
  const names = Object.keys(metrics);
  for (let i = 0; i < names.length; i += 1) {
    const thresholds = metrics[names[i]].thresholds;
    if (!thresholds) {
      continue;
    }
    const exprs = Object.keys(thresholds);
    for (let j = 0; j < exprs.length; j += 1) {
      if (!thresholds[exprs[j]].ok) {
        return false;
      }
    }
  }
  return true;
}

export function handleSummary(data) {
  const m = data.metrics || {};
  const race201 = getCount(m, 'race_created_201');
  const race409 = getCount(m, 'race_conflict_409');
  const raceBad = getCount(m, 'race_unexpected');
  const isoRejected = getCount(m, 'isolation_rejections');
  const isoFailed = getCount(m, 'isolation_failures');
  const dlOk = getCount(m, 'download_success');
  const dlFailed = getCount(m, 'download_failures');
  const spike200 = getCount(m, 'spike_200_ok');
  const spike429 = getCount(m, 'spike_429_throttled');
  const spikeErr = getCount(m, 'spike_server_errors');
  const spikeTotal = spike200 + spike429 + spikeErr;

  const racePass = race201 === 1 && race409 === 2 && raceBad === 0;
  const isoPass = isoRejected === 6 && isoFailed === 0;
  const dlPass = dlOk === 6 && dlFailed === 0;
  const spikePass = spikeErr === 0 && spikeTotal > 0;
  const checksRate = getRate(m, 'checks');
  const overallPass =
    allThresholdsPass(m) && racePass && isoPass && dlPass && spikePass;

  const lines = [
    '',
    '====================================================================',
    '  ShareMai Unified k6 Load, Concurrency & Multiuser Test Summary',
    '====================================================================',
    `  Target BASE_URL : ${BASE_URL}`,
    `  Spike Max VUs   : ${SPIKE_MAX_VUS}`,
    `  OVERALL         : ${overallPass ? 'PASS' : 'FAIL'}`,
    '--------------------------------------------------------------------',
    `  [1] Concurrency / Race Condition  : ${racePass ? 'PASS' : 'FAIL'}`,
    `      201 Created=${race201} (expected 1), 409 Conflict=${race409} (expected 2), Unexpected=${raceBad}`,
    `  [2] Multiuser JWT Isolation       : ${isoPass ? 'PASS' : 'FAIL'}`,
    `      Rejected (401/403)=${isoRejected} (expected 6), Failures=${isoFailed}`,
    `  [3] Concurrent Signed Downloads   : ${dlPass ? 'PASS' : 'FAIL'}`,
    `      Verified Downloads=${dlOk} (expected 6), Failures=${dlFailed}`,
    `  [4] Autoscaling Spike             : ${spikePass ? 'PASS' : 'FAIL'}`,
    `      Total=${spikeTotal}, 200 OK=${spike200}, 429 Throttled=${spike429}, 5xx/Errors=${spikeErr}, p95=${getP95(m, 'spike_duration')}`,
    '--------------------------------------------------------------------',
    `  Checks Pass Rate : ${(checksRate * 100).toFixed(2)}%`,
    `  Overall HTTP p95 : ${getP95(m, 'http_req_duration')}`,
    '====================================================================',
    '',
  ];

  return {
    stdout: lines.join('\n'),
  };
}

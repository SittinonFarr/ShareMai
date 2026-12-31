import { check, sleep } from 'k6';
import exec from 'k6/execution';
import http from 'k6/http';
import { Counter, Trend } from 'k6/metrics';

const BASE_URL = (__ENV.BASE_URL || 'http://localhost:3000')
  .replace(/\/+$/, '')
  .replace(/\/api$/, '');

const USER_A_TOKEN = (__ENV.USER_A_TOKEN || '').trim();
const USER_B_TOKEN = (__ENV.USER_B_TOKEN || '').trim();

const parsedSpikeVus = Number.parseInt(__ENV.SPIKE_MAX_VUS || '45', 10);
const SPIKE_MAX_VUS = Number.isFinite(parsedSpikeVus)
  ? Math.min(100, Math.max(10, parsedSpikeVus))
  : 45;

const parsedScanWait = Number.parseInt(__ENV.SCAN_WAIT_SECONDS || '35', 10);
const SCAN_WAIT_SECONDS = Number.isFinite(parsedScanWait)
  ? Math.min(90, Math.max(5, parsedScanWait))
  : 35;

// Fixed counts keep setup + scenarios 1-3 well within backend @Throttle limits:
// - POST /api/folders: 10/min/IP (3 in setup + 4 in race_condition = 7)
// - POST /api/folders/:name/verify: 10/min/IP (1 in setup + 2 in isolation = 3)
// - Global: 60/min/IP (~34-40 total before autoscaling_spike starts)
const RACE_VUS = 4;
const DOWNLOAD_VUS = 6;
const GUEST_PASSWORD = 'ShareMaiGuest123!';
const WRONG_GUEST_PASSWORD = 'WrongGuestPassword999!';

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
  setupTimeout: '90s',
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
        { duration: '5s', target: Math.max(15, Math.floor(SPIKE_MAX_VUS / 2)) },
        { duration: '15s', target: SPIKE_MAX_VUS },
        { duration: '5s', target: 0 },
      ],
    },
  },
  thresholds: {
    race_created_201: ['count==1'],
    race_conflict_409: [`count==${RACE_VUS - 1}`],
    race_unexpected: ['count==0'],
    isolation_rejections: ['count==6'],
    isolation_failures: ['count==0'],
    download_success: [`count==${DOWNLOAD_VUS}`],
    download_failures: ['count==0'],
    spike_server_errors: ['count==0'],
    checks: ['rate==1.0'],
    'http_req_failed{scenario:race_condition}': ['rate==0'],
    'http_req_failed{scenario:multiuser_isolation}': ['rate==0'],
    'http_req_failed{scenario:concurrent_downloads}': ['rate==0'],
    'http_req_failed{scenario:autoscaling_spike}': ['rate==0'],
  },
};

function authHeaders(token, extra) {
  const headers = { Authorization: `Bearer ${token}` };
  if (extra) {
    const keys = Object.keys(extra);
    for (let i = 0; i < keys.length; i += 1) {
      headers[keys[i]] = extra[keys[i]];
    }
  }
  return headers;
}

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

function buildRunId() {
  const randomPart = Math.random().toString(36).slice(2, 8);
  return `${Date.now().toString(36)}_${randomPart}`;
}

function fetchUserProfile(label, token) {
  const res = http.get(`${BASE_URL}/api/auth/me`, {
    headers: authHeaders(token),
  });
  if (res.status !== 200) {
    throw new Error(
      `setup: ${label} token failed GET /api/auth/me — HTTP ${res.status}: ${res.body}`,
    );
  }
  const body = safeJson(res);
  const user = body && body.user;
  if (!user || !user.id || !user.email) {
    throw new Error(`setup: ${label} /api/auth/me returned unexpected payload`);
  }
  return {
    id: user.id,
    email: user.email,
    token,
  };
}

function createRoom(token, formFields, expectedStatuses) {
  return http.post(`${BASE_URL}/api/folders`, formFields, {
    headers: authHeaders(token),
    responseCallback: http.expectedStatuses(...expectedStatuses),
  });
}

function waitForVerifiedFile(roomName, token, label) {
  const maxAttempts = Math.max(1, Math.ceil(SCAN_WAIT_SECONDS / 1.5));
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    const res = http.get(
      `${BASE_URL}/api/folders/${encodeURIComponent(roomName)}`,
      {
        headers: authHeaders(token),
      },
    );
    if (res.status !== 200) {
      throw new Error(
        `setup: failed to poll room "${roomName}" (${label}) — HTTP ${res.status}: ${res.body}`,
      );
    }
    const body = safeJson(res);
    const file = body && Array.isArray(body.files) ? body.files[0] : null;
    if (!file || !file.id) {
      throw new Error(`setup: missing file in room "${roomName}" (${label})`);
    }
    if (file.scanStatus === 'VERIFIED') {
      return file;
    }
    if (file.scanStatus === 'QUARANTINED') {
      throw new Error(
        `setup: file in room "${roomName}" (${label}) was unexpectedly QUARANTINED: ${file.scanReason || 'unknown'}`,
      );
    }
    sleep(1.5);
  }
  throw new Error(
    `setup: timed out after ${SCAN_WAIT_SECONDS}s waiting for file in "${roomName}" (${label}) to reach VERIFIED scanStatus`,
  );
}

export function setup() {
  if (!USER_A_TOKEN || !USER_B_TOKEN) {
    throw new Error(
      'Missing USER_A_TOKEN or USER_B_TOKEN. Run: make loadtest BASE_URL=<url> USER_A_TOKEN=<jwtA> USER_B_TOKEN=<jwtB>',
    );
  }

  const healthRes = http.get(`${BASE_URL}/api/health`);
  if (healthRes.status !== 200) {
    throw new Error(
      `setup: health check failed at ${BASE_URL}/api/health — HTTP ${healthRes.status}: ${healthRes.body}`,
    );
  }

  const userA = fetchUserProfile('USER_A_TOKEN', USER_A_TOKEN);
  const userB = fetchUserProfile('USER_B_TOKEN', USER_B_TOKEN);
  if (userA.id === userB.id || userA.email === userB.email) {
    throw new Error(
      'setup: USER_A_TOKEN and USER_B_TOKEN must belong to two distinct users for multiuser RBAC isolation tests',
    );
  }

  const runId = buildRunId();
  const raceRoomName = `k6_race_${runId}`;
  const privateRoomName = `k6_priv_${runId}`;
  const viewerRoomName = `k6_view_${runId}`;
  const guestRoomName = `k6_guest_${runId}`;

  const viewerFilename = 'viewer-doc.txt';
  const viewerPayload = `ShareMai v2 verified viewer payload ${runId}`;
  const guestFilename = 'guest-doc.txt';
  const guestPayload = `ShareMai v2 verified guest payload ${runId}`;

  // 1. Private room owned by User A (User B is NOT a member -> must get 404)
  const privRes = createRoom(
    userA.token,
    {
      name: privateRoomName,
      description: 'k6 private isolation room',
      isSearchable: 'false',
      trackActivity: 'false',
      files: http.file(`Private body ${runId}`, 'private-a.txt', 'text/plain'),
    },
    [201],
  );
  if (privRes.status !== 201) {
    const hint =
      privRes.status === 429
        ? ' (rate limited: wait 60s before re-running from the same IP)'
        : '';
    throw new Error(
      `setup: failed to create private room "${privateRoomName}" — HTTP ${privRes.status}: ${privRes.body}${hint}`,
    );
  }

  // 2. Shared room owned by User A with User B invited as VIEWER
  const viewerRes = createRoom(
    userA.token,
    {
      name: viewerRoomName,
      description: 'k6 viewer RBAC & download room',
      isSearchable: 'false',
      trackActivity: 'false',
      members: JSON.stringify([{ email: userB.email, role: 'VIEWER' }]),
      files: http.file(viewerPayload, viewerFilename, 'text/plain'),
    },
    [201],
  );
  if (viewerRes.status !== 201) {
    throw new Error(
      `setup: failed to create viewer room "${viewerRoomName}" — HTTP ${viewerRes.status}: ${viewerRes.body}`,
    );
  }

  // 3. Searchable Guest-Password room owned by User B (User A accesses as Guest VIEWER)
  const guestRes = createRoom(
    userB.token,
    {
      name: guestRoomName,
      description: 'k6 searchable guest password room',
      isSearchable: 'true',
      password: GUEST_PASSWORD,
      trackActivity: 'false',
      files: http.file(guestPayload, guestFilename, 'text/plain'),
    },
    [201],
  );
  if (guestRes.status !== 201) {
    throw new Error(
      `setup: failed to create guest room "${guestRoomName}" — HTTP ${guestRes.status}: ${guestRes.body}`,
    );
  }

  // Wait for async file inspector (local or Cloud Function Gen 2) to mark both download files VERIFIED
  const viewerFile = waitForVerifiedFile(viewerRoomName, userA.token, 'viewerRoom');
  const guestFile = waitForVerifiedFile(guestRoomName, userB.token, 'guestRoom');

  // Obtain one guest roomAccessToken for User A so concurrentDownloads stays well under /verify throttle
  const unlockRes = http.post(
    `${BASE_URL}/api/folders/${encodeURIComponent(guestRoomName)}/verify`,
    JSON.stringify({ password: GUEST_PASSWORD }),
    {
      headers: authHeaders(userA.token, { 'Content-Type': 'application/json' }),
    },
  );
  const unlockBody = safeJson(unlockRes);
  if (unlockRes.status !== 200 || !unlockBody || !unlockBody.roomAccessToken) {
    throw new Error(
      `setup: failed to unlock guest room "${guestRoomName}" — HTTP ${unlockRes.status}: ${unlockRes.body}`,
    );
  }

  return {
    runId,
    raceRoomName,
    privateRoomName,
    viewerRoom: {
      name: viewerRoomName,
      fileId: viewerFile.id,
      filename: viewerFilename,
      expectedBody: viewerPayload,
    },
    guestRoom: {
      name: guestRoomName,
      fileId: guestFile.id,
      filename: guestFilename,
      expectedBody: guestPayload,
      guestTokenForUserA: unlockBody.roomAccessToken,
    },
  };
}

export function raceConditionScenario(data) {
  raceCreated201.add(0);
  raceConflict409.add(0);
  raceUnexpected.add(0);

  const token =
    exec.scenario.iterationInTest % 2 === 0 ? USER_A_TOKEN : USER_B_TOKEN;

  const res = createRoom(
    token,
    {
      name: data.raceRoomName,
      description: 'k6 race condition probe',
      isSearchable: 'false',
      trackActivity: 'false',
      files: http.file(`Race payload ${data.runId}`, 'race.txt', 'text/plain'),
    },
    [201, 409],
  );

  if (res.status === 201) {
    raceCreated201.add(1);
    const body = safeJson(res);
    check(body, {
      'race: 201 returns valid v2 room payload': (b) =>
        b !== null &&
        b.name === data.raceRoomName &&
        b.role === 'OWNER' &&
        b.fileCount === 1,
    });
  } else if (res.status === 409) {
    raceConflict409.add(1);
    check(res, {
      'race: duplicate room creation returns 409 Conflict': (r) =>
        r.status === 409,
    });
  } else {
    raceUnexpected.add(1);
    check(res, {
      'race: status is 201 or 409': (r) => r.status === 201 || r.status === 409,
    });
  }
}

export function multiuserIsolationScenario(data) {
  isolationFailures.add(0);

  const isUserBWorker = exec.scenario.iterationInTest % 2 === 0;

  if (isUserBWorker) {
    // 1. Private room hidden on /exists -> 404
    const privExistsRes = http.get(
      `${BASE_URL}/api/folders/${encodeURIComponent(data.privateRoomName)}/exists`,
      {
        headers: authHeaders(USER_B_TOKEN),
        responseCallback: http.expectedStatuses(404),
      },
    );
    if (
      check(privExistsRes, {
        'isolation: private room /exists returns 404 to non-member': (r) =>
          r.status === 404,
      })
    ) {
      isolationRejections.add(1);
    } else {
      isolationFailures.add(1);
    }

    // 2. Private room details blocked -> 404
    const privGetRes = http.get(
      `${BASE_URL}/api/folders/${encodeURIComponent(data.privateRoomName)}`,
      {
        headers: authHeaders(USER_B_TOKEN),
        responseCallback: http.expectedStatuses(404),
      },
    );
    if (
      check(privGetRes, {
        'isolation: private room GET returns 404 to non-member': (r) =>
          r.status === 404,
      })
    ) {
      isolationRejections.add(1);
    } else {
      isolationFailures.add(1);
    }

    // Invited VIEWER can read room -> 200
    const viewerGetRes = http.get(
      `${BASE_URL}/api/folders/${encodeURIComponent(data.viewerRoom.name)}`,
      {
        headers: authHeaders(USER_B_TOKEN),
      },
    );
    const viewerBody = safeJson(viewerGetRes);
    check(viewerGetRes, {
      'isolation: invited VIEWER can read shared room (200)': (r) =>
        r.status === 200 && viewerBody !== null && viewerBody.role === 'VIEWER',
    });

    // 3. Invited VIEWER PATCH file mutation -> 403
    const viewerPatchRes = http.patch(
      `${BASE_URL}/api/folders/${encodeURIComponent(data.viewerRoom.name)}/files/${encodeURIComponent(data.viewerRoom.fileId)}`,
      JSON.stringify({ description: 'unauthorized edit' }),
      {
        headers: authHeaders(USER_B_TOKEN, { 'Content-Type': 'application/json' }),
        responseCallback: http.expectedStatuses(403),
      },
    );
    if (
      check(viewerPatchRes, {
        'isolation: invited VIEWER file edit returns 403': (r) =>
          r.status === 403,
      })
    ) {
      isolationRejections.add(1);
    } else {
      isolationFailures.add(1);
    }

    // 4. Invited VIEWER DELETE file mutation -> 403
    const viewerDeleteRes = http.del(
      `${BASE_URL}/api/folders/${encodeURIComponent(data.viewerRoom.name)}/files/${encodeURIComponent(data.viewerRoom.fileId)}`,
      null,
      {
        headers: authHeaders(USER_B_TOKEN),
        responseCallback: http.expectedStatuses(403),
      },
    );
    if (
      check(viewerDeleteRes, {
        'isolation: invited VIEWER file delete returns 403': (r) =>
          r.status === 403,
      })
    ) {
      isolationRejections.add(1);
    } else {
      isolationFailures.add(1);
    }
  } else {
    // Searchable room /exists indicates guest password required -> 200
    const existsRes = http.get(
      `${BASE_URL}/api/folders/${encodeURIComponent(data.guestRoom.name)}/exists`,
      {
        headers: authHeaders(USER_A_TOKEN),
      },
    );
    const existsBody = safeJson(existsRes);
    check(existsRes, {
      'isolation: searchable room /exists prompts guest password': (r) =>
        r.status === 200 &&
        existsBody !== null &&
        existsBody.access === 'guest' &&
        existsBody.requiresPassword === true,
    });

    // 5. Wrong Guest Password -> 401 Unauthorized
    const wrongPassRes = http.post(
      `${BASE_URL}/api/folders/${encodeURIComponent(data.guestRoom.name)}/verify`,
      JSON.stringify({ password: WRONG_GUEST_PASSWORD }),
      {
        headers: authHeaders(USER_A_TOKEN, { 'Content-Type': 'application/json' }),
        responseCallback: http.expectedStatuses(401),
      },
    );
    if (
      check(wrongPassRes, {
        'isolation: wrong guest password returns 401': (r) => r.status === 401,
      })
    ) {
      isolationRejections.add(1);
    } else {
      isolationFailures.add(1);
    }

    // Correct Guest Password -> 200 { roomAccessToken, role: VIEWER }
    const rightPassRes = http.post(
      `${BASE_URL}/api/folders/${encodeURIComponent(data.guestRoom.name)}/verify`,
      JSON.stringify({ password: GUEST_PASSWORD }),
      {
        headers: authHeaders(USER_A_TOKEN, { 'Content-Type': 'application/json' }),
      },
    );
    const rightPassBody = safeJson(rightPassRes);
    const guestToken = (rightPassBody && rightPassBody.roomAccessToken) || '';
    check(rightPassRes, {
      'isolation: valid guest password unlocks VIEWER token': (r) =>
        r.status === 200 &&
        rightPassBody !== null &&
        rightPassBody.role === 'VIEWER' &&
        guestToken.length > 0,
    });

    // Guest VIEWER can read room with X-Room-Token -> 200
    const guestGetRes = http.get(
      `${BASE_URL}/api/folders/${encodeURIComponent(data.guestRoom.name)}`,
      {
        headers: authHeaders(USER_A_TOKEN, { 'X-Room-Token': guestToken }),
      },
    );
    check(guestGetRes, {
      'isolation: unlocked guest VIEWER reads room (200)': (r) =>
        r.status === 200,
    });

    // 6. Guest VIEWER mutation -> 403 Forbidden
    const guestPatchRes = http.patch(
      `${BASE_URL}/api/folders/${encodeURIComponent(data.guestRoom.name)}/files/${encodeURIComponent(data.guestRoom.fileId)}`,
      JSON.stringify({ description: 'guest unauthorized edit' }),
      {
        headers: authHeaders(USER_A_TOKEN, {
          'Content-Type': 'application/json',
          'X-Room-Token': guestToken,
        }),
        responseCallback: http.expectedStatuses(403),
      },
    );
    if (
      check(guestPatchRes, {
        'isolation: guest VIEWER file edit returns 403': (r) => r.status === 403,
      })
    ) {
      isolationRejections.add(1);
    } else {
      isolationFailures.add(1);
    }
  }
}

export function concurrentDownloadsScenario(data) {
  downloadFailures.add(0);

  const idx = exec.scenario.iterationInTest;
  let targetRoom;
  let headers;

  if (idx % 3 === 0) {
    targetRoom = data.viewerRoom;
    headers = authHeaders(USER_A_TOKEN);
  } else if (idx % 3 === 1) {
    targetRoom = data.viewerRoom;
    headers = authHeaders(USER_B_TOKEN);
  } else {
    targetRoom = data.guestRoom;
    headers = authHeaders(USER_A_TOKEN, {
      'X-Room-Token': data.guestRoom.guestTokenForUserA,
    });
  }

  const metaRes = http.get(
    `${BASE_URL}/api/folders/${encodeURIComponent(targetRoom.name)}/files/${encodeURIComponent(targetRoom.fileId)}/download`,
    { headers },
  );
  const metaBody = safeJson(metaRes);
  const metaOk = check(metaRes, {
    'download: signed URL returns 200 with 60s expiry': (r) =>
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
      contentDisposition.includes(targetRoom.filename),
    'download: payload body matches uploaded content': (r) =>
      r.body === targetRoom.expectedBody,
  };
  if (isLocalDownload) {
    fileChecks['download: local endpoint sets X-Content-Type-Options nosniff'] =
      () => contentTypeOptions.toLowerCase() === 'nosniff';
  }

  if (check(fileRes, fileChecks)) {
    downloadSuccess.add(1);
  } else {
    downloadFailures.add(1);
  }
}

export function autoscalingSpikeScenario(data) {
  spike200Ok.add(0);
  spike429Throttled.add(0);
  spikeServerErrors.add(0);

  const slot = exec.scenario.iterationInTest % 3;
  let res;

  if (slot === 0) {
    res = http.get(
      `${BASE_URL}/api/folders/${encodeURIComponent(data.viewerRoom.name)}`,
      {
        headers: authHeaders(USER_A_TOKEN),
        responseCallback: http.expectedStatuses(200, 429),
      },
    );
  } else if (slot === 1) {
    res = http.get(
      `${BASE_URL}/api/folders/${encodeURIComponent(data.guestRoom.name)}/exists`,
      {
        headers: authHeaders(USER_B_TOKEN),
        responseCallback: http.expectedStatuses(200, 429),
      },
    );
  } else {
    res = http.get(`${BASE_URL}/api/folders`, {
      headers: authHeaders(USER_A_TOKEN),
      responseCallback: http.expectedStatuses(200, 429),
    });
  }

  spikeDuration.add(res.timings.duration);

  if (res.status === 200) {
    spike200Ok.add(1);
  } else if (res.status === 429) {
    spike429Throttled.add(1);
  } else {
    spikeServerErrors.add(1);
  }

  check(res, {
    'spike: response is 200 or 429 (zero 5xx)': (r) =>
      r.status === 200 || r.status === 429,
  });

  // Minimal sleep keeps in-flight concurrency above --concurrency 10 to trigger 0->1->2 scaling
  sleep(0.01);
}

export function teardown(data) {
  if (!data) {
    return;
  }
  const cleanupTargets = [
    { name: data.privateRoomName, token: USER_A_TOKEN },
    { name: data.viewerRoom && data.viewerRoom.name, token: USER_A_TOKEN },
    { name: data.guestRoom && data.guestRoom.name, token: USER_B_TOKEN },
    { name: data.raceRoomName, token: USER_A_TOKEN },
    { name: data.raceRoomName, token: USER_B_TOKEN },
  ];

  for (let i = 0; i < cleanupTargets.length; i += 1) {
    const item = cleanupTargets[i];
    if (!item.name || !item.token) {
      continue;
    }
    http.del(
      `${BASE_URL}/api/folders/${encodeURIComponent(item.name)}?permanent=true`,
      null,
      {
        headers: authHeaders(item.token),
        responseCallback: http.expectedStatuses(200, 403, 404, 429),
      },
    );
  }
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

  const racePass = race201 === 1 && race409 === RACE_VUS - 1 && raceBad === 0;
  const isoPass = isoRejected === 6 && isoFailed === 0;
  const dlPass = dlOk === DOWNLOAD_VUS && dlFailed === 0;
  const spikePass = spikeErr === 0 && spikeTotal > 0;
  const checksRate = getRate(m, 'checks');
  const overallPass =
    allThresholdsPass(m) && racePass && isoPass && dlPass && spikePass;

  const lines = [
    '',
    '========================================================================',
    '  ShareMai v2 Unified k6 Load, Concurrency & Multiuser RBAC Summary',
    '========================================================================',
    `  Target BASE_URL : ${BASE_URL}`,
    `  Spike Max VUs   : ${SPIKE_MAX_VUS}`,
    `  OVERALL         : ${overallPass ? 'PASS' : 'FAIL'}`,
    '------------------------------------------------------------------------',
    `  [1] Concurrency / Race Condition     : ${racePass ? 'PASS' : 'FAIL'}`,
    `      201 Created=${race201} (expected 1), 409 Conflict=${race409} (expected ${RACE_VUS - 1}), Unexpected=${raceBad}`,
    `  [2] Multiuser & RBAC Isolation       : ${isoPass ? 'PASS' : 'FAIL'}`,
    `      Rejected (404/403/401)=${isoRejected} (expected 6), Failures=${isoFailed}`,
    `  [3] Concurrent Verified Downloads    : ${dlPass ? 'PASS' : 'FAIL'}`,
    `      Verified Downloads=${dlOk} (expected ${DOWNLOAD_VUS}), Failures=${dlFailed}`,
    `  [4] Autoscaling Spike                : ${spikePass ? 'PASS' : 'FAIL'}`,
    `      Total=${spikeTotal}, 200 OK=${spike200}, 429 Throttled=${spike429}, 5xx/Errors=${spikeErr}, p95=${getP95(m, 'spike_duration')}`,
    '------------------------------------------------------------------------',
    `  Checks Pass Rate : ${(checksRate * 100).toFixed(2)}%`,
    `  Overall HTTP p95 : ${getP95(m, 'http_req_duration')}`,
    '========================================================================',
    '',
  ];

  return {
    stdout: lines.join('\n'),
  };
}

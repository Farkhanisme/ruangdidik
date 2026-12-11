/* global __ENV, __VU, open */
import http from 'k6/http';
import { check } from 'k6';

// Satu VU = satu peserta; 500 VU submit serentak. Data dari loadtest-seed.ts.
const tokens = JSON.parse(open('tokens.json'));

export const options = {
  scenarios: {
    submit: {
      executor: 'per-vu-iterations',
      vus: tokens.length,
      iterations: 1,
      maxDuration: '5m',
    },
  },
  thresholds: {
    http_req_failed: ['rate<0.01'],
    http_req_duration: ['p(95)<3000'],
  },
  summaryTrendStats: ['avg', 'min', 'med', 'p(90)', 'p(95)', 'max'],
};

export default function () {
  const item = tokens[__VU - 1];
  const base = __ENV.BASE_URL || 'http://127.0.0.1:3000';
  const res = http.post(
    `${base}/v1/participant/exams/${item.examId}/submit`,
    JSON.stringify({ sessionToken: item.sessionToken, answers: item.answers }),
    {
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${item.accessToken}`,
      },
      timeout: '120s',
    },
  );

  check(res, {
    ok: (response) => response.status === 200 && response.json('data.alreadySubmitted') === false,
  });
}

// Each signed-in user queries BigQuery as themselves.
//
// OIDC token configs (Admin -> OIDC):
//   "bigquery-sanjeev-testing"  Token subject = Signed-in user, subject {user_email}.
//                               Delivered in securityContext.cubeCloud.oidcTokens.
// Deployment identity: the service account key in CUBEJS_DB_BQ_CREDENTIALS. Only the
// refresh worker and connection checks use it.
const { IdentityPoolClient } = require('google-auth-library');

const TOKEN_CONFIG_NAME = 'bigquery-sanjeev-testing';
// The provider for signed-in users. It must equal the token config's Custom audience.
const USER_POOL_AUDIENCE =
  '//iam.googleapis.com/projects/145090578603/locations/global/workloadIdentityPools/cube-users-pool/providers/d3-demo-users';
// Google rejects this value, so a user with no token gets no data.
const DENY_TOKEN = 'no-per-user-token';

// Fail closed: only the views listed here can be queried. Each one has an access policy.
const GOVERNED = ['orders_transactions', 'revenue', 'pipeline', 'whoami_view'];

const userToken = (sc) => sc?.cubeCloud?.oidcTokens?.[TOKEN_CONFIG_NAME];
const username = (sc) => sc?.cubeCloud?.username;
const isRefreshWorker = (sc) => sc?.refreshWorker === true;
const isSystemContext = (sc) => sc == null || Object.keys(sc).length === 0;

// A member is "view.name", or an expression object (or the same as JSON) that names its view
const viewOf = (member) => {
  const m = typeof member === 'string' && member.trim().startsWith('{') ? JSON.parse(member) : member;
  return typeof m === 'object' && m !== null ? m.cubeName || 'unknown' : String(m).split('.')[0];
};

const viewsIn = (query) => {
  const found = new Set();
  const walk = (filters) => (filters || []).forEach((f) => {
    const member = f.member || f.dimension;
    if (member) found.add(viewOf(member));
    walk(f.and);
    walk(f.or);
  });
  ['measures', 'dimensions', 'segments'].forEach((k) => (query[k] || []).forEach((m) => found.add(viewOf(m))));
  (query.timeDimensions || []).forEach((t) => found.add(viewOf(t.dimension)));
  walk(query.filters);
  return [...found];
};

module.exports = {
  // Same sync as cube.py on wp-engine-demo. Off the production branch, Cube publishes to a
  // separate Tableau project with the branch name added.
  semanticLayerSync: () => [
    {
      name: 'Tableau Cloud Sync',
      type: 'tableau-cloud',
      config: {
        database: 'Cube Cloud: wp-engine-demo',
        region: '10ay',
        site: 'cube',
        personalAccessToken: 'wp-engine-demo',
        personalAccessTokenSecret: process.env.CUBE_SLS_TABLEAU_CLOUD_PERSONAL_ACCESS_TOKEN_SECRET,
      },
    },
  ],

  // The refresh worker is identified by an explicit flag, never by "no user".
  scheduledRefreshContexts: async () => [{ securityContext: { refreshWorker: true } }],

  queryRewrite: (query, { securityContext: sc }) => {
    if (!isRefreshWorker(sc) && !username(sc)) {
      throw new Error('Per-user identity required: this request has no Cube user.');
    }
    const blocked = viewsIn(query).filter((v) => !GOVERNED.includes(v)).sort();
    if (blocked.length) throw new Error(`Refused: no access policy for ${blocked.join(', ')}`);
    return query;
  },

  // A separate connection and cache per user and per token, so users never share results.
  contextToOrchestratorId: ({ securityContext: sc }) => {
    if (isRefreshWorker(sc)) return 'refresh_worker';
    if (isSystemContext(sc)) return 'system';
    return username(sc) ? `user_${username(sc)}_${userToken(sc)?.issuedAt ?? 'none'}` : 'no_user';
  },

  // Never throw here: Cube also calls this to learn the driver type.
  driverFactory: ({ securityContext: sc, dataSource }) => {
    if (isRefreshWorker(sc) || isSystemContext(sc)) return { type: 'bigquery', dataSource };
    const t = userToken(sc);
    return {
      type: 'bigquery',
      dataSource,
      // Drop the service account key, so a user's query can never fall back to it.
      credentials: undefined,
      keyFilename: undefined,
      exportBucket: undefined,
      authClient: new IdentityPoolClient({
        audience: USER_POOL_AUDIENCE,
        subject_token_type: 'urn:ietf:params:oauth:token-type:jwt',
        token_url: 'https://sts.googleapis.com/v1/token',
        subject_token_supplier: {
          getSubjectToken: async () => (t?.status === 'active' && t.token ? t.token : DENY_TOKEN),
        },
      }),
    };
  },
};

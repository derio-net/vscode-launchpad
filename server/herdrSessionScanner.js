const { createCliScanner, mapWithLimit, safeErrorCode } = require('./herdrCli');

const MAX_CONCURRENT_REMOTE_SOURCES = 4;
const unwrapResult = (payload) => payload?.result ?? payload;

const readProfiles = (payload) => {
  const result = unwrapResult(payload);
  if (Array.isArray(result)) return result;
  if (Array.isArray(result?.machines)) return result.machines;
  if (Array.isArray(result?.profiles)) return result.profiles;
  throw Object.assign(new Error('Herdr returned an invalid machine list'), { code: 'INVALID_MACHINE_LIST' });
};

const firstString = (...values) => values.find(value => typeof value === 'string' && value.trim())?.trim();

const normalizeProfile = (profile) => {
  if (!profile || typeof profile !== 'object') return null;

  const id = firstString(profile.id, profile.profile_id, profile.machine_id, profile.label, profile.name);
  if (!id) return null;

  return {
    id,
    label: firstString(profile.label, profile.name, id),
    target: firstString(profile.ssh_target, profile.sshTarget, profile.target, profile.host) || null,
    enabled: profile.enabled !== false && profile.is_enabled !== false,
  };
};

const readSnapshot = (payload, source) => {
  const result = unwrapResult(payload);
  const snapshot = result?.snapshot ?? result;
  if (!snapshot || typeof snapshot !== 'object' || !Array.isArray(snapshot.agents)) {
    throw Object.assign(new Error(`Herdr returned an invalid session snapshot for ${source}`), { code: 'INVALID_SNAPSHOT' });
  }
  return snapshot;
};

const createHerdrSessionScanner = ({
  executable = process.env.HERDR_CLI_PATH || 'herdr',
  maxConcurrentRemoteSources = MAX_CONCURRENT_REMOTE_SOURCES,
  ...options
} = {}) => createCliScanner({ ...options, executable }, async (commandJson) => {
  const querySource = async ({ id, label, kind, target }, args) => {
    try {
      const payload = await commandJson(args, label);
      const snapshot = readSnapshot(payload, label);
      return {
        sessionSource: {
          hostId: id,
          hostLabel: label,
          kind,
          target: target || null,
          snapshot,
        },
        sourceStatus: { id, label, kind, target: target || null, available: true, errorCode: null },
      };
    } catch (error) {
      return {
        sessionSource: null,
        sourceStatus: { id, label, kind, target: target || null, available: false, errorCode: safeErrorCode(error) },
      };
    }
  };

  const queryMachines = async () => {
    let profiles;
    try {
      const catalog = await commandJson(['machine', 'list', '--json'], 'machine list');
      profiles = readProfiles(catalog).map(normalizeProfile).filter(profile => profile?.enabled);
    } catch (error) {
      return [{ sourceStatus: {
        id: 'machine-list', label: 'Remote machine profiles', kind: 'catalog',
        available: false, errorCode: safeErrorCode(error),
      } }];
    }
    return mapWithLimit(profiles, maxConcurrentRemoteSources, profile =>
      querySource({ ...profile, kind: 'remote' }, ['--machine', profile.id, 'api', 'snapshot'])
    );
  };

  const [local, remotes] = await Promise.all([
    querySource({ id: 'local', label: 'Local', kind: 'local', target: null }, ['api', 'snapshot']),
    queryMachines(),
  ]);
  const sessions = [];
  const sources = [];
  for (const { sessionSource, sourceStatus } of [local, ...remotes]) {
    if (sessionSource) sessions.push(sessionSource);
    sources.push(sourceStatus);
  }
  return { sessions, sources };
});

module.exports = {
  createHerdrSessionScanner,
  readProfiles,
  normalizeProfile,
  readSnapshot,
  MAX_CONCURRENT_REMOTE_SOURCES,
};

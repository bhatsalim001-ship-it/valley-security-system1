'use strict';

const fs = require('node:fs');
const { createHash, randomUUID } = require('node:crypto');

function digest(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

function onDisk(file) {
  try {
    if (!fs.lstatSync(file).isFile()) throw conflict();
    return digest(fs.readFileSync(file));
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}

function atomicWrite(destination, text) {
  const temp = destination + '.' + randomUUID() + '.tmp';
  try {
    fs.writeFileSync(temp, text, { flag: 'wx', mode: 0o600, flush: true });
    fs.renameSync(temp, destination);
  } catch (error) {
    if (error.code !== 'EEXIST') fs.rmSync(temp, { force: true });
    throw error;
  }
}

function conflict() {
  return Object.assign(Error('Local files disagree. Review the matched backup.'), { code: 'LOCAL_PAIR_CONFLICT' });
}

// Single writer only. Prepare private media before publishing the employee
// database. The database rename is the commit point. On restart, accept only
// exact file versions recorded in the checksum journal.
function createLocalPair(dbPath, mediaPath) {
  const journalPath = dbPath + '.pair';
  const stagedPath = mediaPath + '.pending';
  let blocked = false;

  function assertReady() {
    if (blocked) throw conflict();
  }

  function recover() {
    blocked = true;
    const staged = onDisk(stagedPath);
    if (onDisk(journalPath) === null) {
      if (staged !== null) throw conflict();
      blocked = false;
      return false;
    }
    const journal = JSON.parse(fs.readFileSync(journalPath, 'utf8'));
    const { version, oldDb, newDb, oldMedia, newMedia } = journal;
    const valid = hash => typeof hash === 'string' && /^[0-9a-f]{64}$/.test(hash);
    if (version !== 1 || !valid(newDb) || !valid(newMedia) || oldDb === newDb || oldMedia === newMedia ||
        (oldDb !== null && !valid(oldDb)) || (oldMedia !== null && !valid(oldMedia)) ||
        (staged !== null && staged !== newMedia)) throw conflict();

    const db = onDisk(dbPath);
    const media = onDisk(mediaPath);
    if (db === oldDb && media === oldMedia) {
      if (staged !== null) fs.unlinkSync(stagedPath);
    } else if (db === newDb && media === oldMedia && staged === newMedia) {
      fs.renameSync(stagedPath, mediaPath);
    } else if (db !== newDb || media !== newMedia || staged !== null) {
      throw conflict();
    }
    fs.unlinkSync(journalPath);
    blocked = false;
    return db === newDb;
  }

  function commit(db, media) {
    assertReady();
    if (onDisk(journalPath) !== null || onDisk(stagedPath) !== null) {
      blocked = true;
      throw conflict();
    }
    const dbText = JSON.stringify(db, null, 2);
    const mediaText = JSON.stringify(media, null, 2);
    const oldDb = onDisk(dbPath), newDb = digest(dbText);
    const oldMedia = onDisk(mediaPath), newMedia = digest(mediaText);
    if (oldMedia === newMedia) return atomicWrite(dbPath, dbText);
    if (oldDb === newDb) return atomicWrite(mediaPath, mediaText);
    atomicWrite(journalPath, JSON.stringify({ version: 1, oldDb, newDb, oldMedia, newMedia }));
    try {
      atomicWrite(stagedPath, mediaText);
      atomicWrite(dbPath, dbText);
      fs.renameSync(stagedPath, mediaPath);
      fs.unlinkSync(journalPath);
    } catch (error) {
      // A successful recovery after the commit point already published this
      // request. Returning an error there would encourage duplicate retries.
      if (!recover()) throw error;
    }
  }

  return { assertReady, commit, recover };
}

module.exports = { createLocalPair, atomicWrite };

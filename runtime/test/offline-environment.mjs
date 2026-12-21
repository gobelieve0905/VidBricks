// Import this module first, before any client or persistent state module.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const home=fs.mkdtempSync(path.join(os.tmpdir(),'vidbricks-isolated-client-'));
process.env.VIDBRICKS_HOME=home;
delete process.env.VIDBRICKS_AGENT;
process.env.VIDBRICKS_SYSTEM_PI='off';
process.env.VIDBRICKS_PI=path.join(home,'unavailable.mjs');
process.env.npm_config_offline='true';
process.once('exit',()=>fs.rmSync(home,{recursive:true,force:true,maxRetries:3}));

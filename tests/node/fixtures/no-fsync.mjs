import {FileHandle, DirectoryHandle} from '../../../lib/safe-fs/index.mjs';

function sync() {
  this.stat();
}

FileHandle.prototype.sync = sync;
DirectoryHandle.prototype.sync = sync;

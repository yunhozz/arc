import {FileHandle, DirectoryHandle, descriptorOf} from '../../../lib/safe-fs/index.mjs';

function sync() {
  descriptorOf(this);
}

FileHandle.prototype.sync = sync;
DirectoryHandle.prototype.sync = sync;

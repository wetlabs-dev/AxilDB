"""Stage a quiescent media copy in private, newly allocated storage.

Only call with trusted directory handles from the maintenance controller.
Never chown the source. A failed stage must be discarded by the operator.
"""
import hashlib
import os
import stat

MANAGED = ('uploads', 'labels', 'backups')
FLAGS = os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK


def _copy(source, destination, device, uid, gid, digest):
    for name in sorted(os.listdir(source)):
        item = os.stat(name, dir_fd=source, follow_symlinks=False)
        folder = stat.S_ISDIR(item.st_mode)
        if item.st_dev != device or not (folder or (stat.S_ISREG(item.st_mode) and item.st_nlink == 1)):
            raise ValueError('Unexpected link, device or special file in managed storage')
        if name == '.migration':
            raise ValueError('Review migration state before staging')
        src = os.open(name, FLAGS, dir_fd=source)
        try:
            if not os.path.samestat(os.fstat(src), item):
                raise ValueError('Source identity changed')
            digest.update((b'D' if folder else b'F') + os.fsencode(name) + b'\0')
            if folder:
                os.mkdir(name, 0o700, dir_fd=destination)
                dst = os.open(name, FLAGS | os.O_DIRECTORY, dir_fd=destination)
            else:
                dst = os.open(name, os.O_RDWR | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW,
                              0o600, dir_fd=destination)
            try:
                if folder:
                    _copy(src, dst, device, uid, gid, digest)
                    digest.update(b'E')
                else:
                    content = hashlib.sha256()
                    while chunk := os.read(src, 1024*1024):
                        content.update(chunk)
                        if os.write(dst, chunk) != len(chunk):
                            raise IOError('Incomplete copy')
                    os.fsync(dst)
                    os.lseek(dst, 0, os.SEEK_SET)
                    verify = hashlib.sha256()
                    while chunk := os.read(dst, 1024*1024):
                        verify.update(chunk)
                    if verify.digest() != content.digest():
                        raise IOError('Content verification failed')
                    digest.update(content.digest())
                end = os.fstat(src)
                if (item.st_ctime_ns, item.st_size) != (end.st_ctime_ns, end.st_size):
                    raise ValueError('Source changed during staging')
                os.fchown(dst, uid, gid)
                os.utime(dst, ns=(item.st_atime_ns, item.st_mtime_ns))
                os.fsync(dst)
            finally:
                os.close(dst)
        finally:
            os.close(src)


def stage(root, private_destination, uid=10001, gid=10001):
    """Source is the installation root. Destination must be outside it."""
    if os.listdir(private_destination) or os.fstat(private_destination).st_mode & 0o077:
        raise ValueError('Expected empty private stage')
    # Reject a destination nested inside any part of the source tree.
    ancestor = os.dup(private_destination)
    try:
        while True:
            if os.path.samestat(os.fstat(ancestor), os.fstat(root)):
                raise ValueError('Destination must be outside the installation')
            parent = os.open('..', FLAGS | os.O_DIRECTORY, dir_fd=ancestor)
            if os.path.samestat(os.fstat(parent), os.fstat(ancestor)):
                os.close(parent)
                break
            os.close(ancestor)
            ancestor = parent
    finally:
        os.close(ancestor)
    result = {}
    for name in MANAGED:
        parent = os.dup(root) if name == 'backups' else os.open(
            'public', FLAGS | os.O_DIRECTORY, dir_fd=root)
        try:
            src = os.open(name, FLAGS | os.O_DIRECTORY, dir_fd=parent)
        finally:
            os.close(parent)
        try:
            os.mkdir(name, 0o700, dir_fd=private_destination)
            dst = os.open(name, FLAGS | os.O_DIRECTORY, dir_fd=private_destination)
            try:
                digest = hashlib.sha256()
                _copy(src, dst, os.fstat(src).st_dev, uid, gid, digest)
                os.fchown(dst, uid, gid)
                os.fsync(dst)
                result[name] = digest.hexdigest()
            finally:
                os.close(dst)
        finally:
            os.close(src)
    os.fsync(private_destination)
    return result

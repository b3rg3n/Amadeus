import { attachmentsSchema, type Attachment } from '../../shared/attachment';

let database: Promise<IDBDatabase> | undefined;
function open() {
  return database ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('amadeus-attachment-drafts', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('files');
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const db = request.result;
      db.onclose = () => { database = undefined; };
      resolve(db);
    };
  }).catch(error => { database = undefined; throw error; });
}

async function transaction<T>(mode: IDBTransactionMode, run: (store: IDBObjectStore) => IDBRequest<T>) {
  const db = await open();
  return new Promise<T>((resolve, reject) => {
    const tx = db.transaction('files', mode);
    const request = run(tx.objectStore('files'));
    tx.oncomplete = () => resolve(request.result);
    tx.onabort = () => reject(tx.error);
  });
}

export async function readAttachments(key: string): Promise<Attachment[]> {
  const files = await transaction('readonly', store => store.get(key));
  return files === undefined ? [] : attachmentsSchema.parse(files);
}

export function saveAttachments(key: string, files: Attachment[]) {
  return files.length ? transaction('readwrite', store => store.put(files, key))
    : transaction('readwrite', store => store.delete(key));
}

export function forgetAttachments(prefix: string) {
  return transaction('readwrite', store => store.delete(IDBKeyRange.bound(prefix, prefix + '\uffff')));
}

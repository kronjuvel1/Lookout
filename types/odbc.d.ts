// The odbc package is optional (live mode only), so it may not be installed when type checking.
// This is the part of its API Lookout uses; server/collector.js has the details.
declare module 'odbc' {
  interface Connection {
    query(sql: string, options?: { timeout?: number }): Promise<any[]>;
    close(): Promise<void>;
  }
  const odbc: { connect(connectionString: string): Promise<Connection> };
  export default odbc;
}

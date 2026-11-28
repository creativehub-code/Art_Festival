const { AsyncLocalStorage } = require("async_hooks");
const { MissingTransactionSessionError } = require("./lockErrors");

const txAsyncLocalStorage = new AsyncLocalStorage();

/**
 * Execute fn within an AsyncLocalStorage transaction context so guarded Mongoose
 * models can verify every query/write carries the active transaction session.
 */
function runWithTransactionContext(context, fn) {
  return txAsyncLocalStorage.run(context, fn);
}

function runOutsideTransactionContext(fn) {
  return txAsyncLocalStorage.exit(fn);
}

function getActiveTransactionContext() {
  return txAsyncLocalStorage.getStore() || null;
}

function shouldEnforceStrictly() {
  return process.env.NODE_ENV !== "production";
}

function assertSessionBound(actualSession, opName, modelName, bypassFlag) {
  if (bypassFlag) return;
  const activeTx = txAsyncLocalStorage.getStore();
  if (!activeTx || !activeTx.session) return;

  if (!actualSession || actualSession !== activeTx.session) {
    const msg = `[TxSessionGuard] Operation '${modelName}.${opName}' executed inside active transaction '${activeTx.operationName}' without the active MongoDB session`;
    if (shouldEnforceStrictly()) {
      throw new MissingTransactionSessionError(msg);
    }
    console.error(msg);
  }
}

const GUARDED_QUERY_HOOKS = [
  "find",
  "findOne",
  "findOneAndUpdate",
  "findOneAndDelete",
  "findOneAndReplace",
  "updateOne",
  "updateMany",
  "deleteOne",
  "deleteMany",
  "countDocuments",
];

/**
 * Mongoose schema plugin enforcing that all DB operations on guarded models
 * invoked within an active `withTransactionRetry` context pass `{ session }`.
 */
function applyTxSessionGuard(schema) {
  for (const hook of GUARDED_QUERY_HOOKS) {
    schema.pre(hook, async function () {
      const opts = this.getOptions ? this.getOptions() : {};
      const modelName = this.model?.modelName || "UnknownModel";
      assertSessionBound(opts.session, hook, modelName, Boolean(opts.bypassTxSessionGuard));
    });
  }

  schema.pre("aggregate", async function () {
    const opts = this.options || {};
    const modelName = this._model?.modelName || "UnknownModel";
    assertSessionBound(opts.session, "aggregate", modelName, Boolean(opts.bypassTxSessionGuard));
  });

  schema.pre("save", async function () {
    const session = typeof this.$session === "function" ? this.$session() : null;
    const modelName = this.constructor?.modelName || "UnknownModel";
    assertSessionBound(session, "save", modelName, false);
  });

  schema.pre("validate", async function () {
    // Runs for both doc.save({ session }) and Model.insertMany(docs, { session }).
    // Only enforce when inside an active transaction and doc is being persisted/validated there.
    const activeTx = txAsyncLocalStorage.getStore();
    if (!activeTx || !activeTx.session) return;
    const session = typeof this.$session === "function" ? this.$session() : null;
    const modelName = this.constructor?.modelName || "UnknownModel";
    assertSessionBound(session, "validate/write", modelName, false);
  });
}

module.exports = {
  runWithTransactionContext,
  runOutsideTransactionContext,
  getActiveTransactionContext,
  applyTxSessionGuard,
  MissingTransactionSessionError,
};

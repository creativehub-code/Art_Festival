class LockOwnershipLostError extends Error {
  constructor(message = "Distributed lock ownership lost or lease expired") {
    super(message);
    this.name = "LockOwnershipLostError";
    this.statusCode = 409;
    this.isRetryable = false;
  }
}

class LockAcquisitionTimeoutError extends Error {
  constructor(
    message = "Resource is currently busy. Please retry in a few seconds."
  ) {
    super(message);
    this.name = "LockAcquisitionTimeoutError";
    this.statusCode = 409;
    this.isRetryable = false;
  }
}

class TransactionDeadlineExceededError extends Error {
  constructor(message = "Transaction exceeded its maximum time budget") {
    super(message);
    this.name = "TransactionDeadlineExceededError";
    this.statusCode = 503;
    this.isRetryable = false;
  }
}

class MissingTransactionSessionError extends Error {
  constructor(message) {
    super(message);
    this.name = "MissingTransactionSessionError";
    this.statusCode = 500;
    this.isRetryable = false;
  }
}

module.exports = {
  LockOwnershipLostError,
  LockAcquisitionTimeoutError,
  TransactionDeadlineExceededError,
  MissingTransactionSessionError,
};

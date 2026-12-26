function readNumber(name, defaultValue, isValid, requirement) {
    const raw = process.env[name] || defaultValue;
    const value = Number(raw);

    if (!Number.isFinite(value) || !isValid(value)) {
        throw new Error(`${name} must be ${requirement}, but it is "${raw}"`);
    }

    return value;
}

// Each request takes one token, so a smaller bucket could never allow a request.
export const capacity = readNumber(
    "RATE_LIMIT_CAPACITY", 5, (value) => value >= 1, "a number that is 1 or more"
);

export const refillRate = readNumber(
    "RATE_LIMIT_REFILL_RATE", 0.5, (value) => value > 0, "a number greater than 0"
);

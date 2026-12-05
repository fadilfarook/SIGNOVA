// Unknown /api routes get a JSON 404 instead of Express's HTML page
exports.notFound = (req, res) => {
    res.status(404).json({ message: 'Route not found' });
};

// Every error ends up here and leaves as { message }
exports.errorHandler = (err, req, res, next) => {
    if (res.headersSent) return next(err);

    let status = err.status || err.statusCode || 500;
    let message = err.message;

    if (err.type === 'entity.parse.failed') {
        status = 400;
        message = 'Invalid JSON in request body';
    } else if (err.name === 'CastError') {
        status = 400;
        message = 'Invalid id';
    } else if (err.name === 'ValidationError') {
        status = 400;
        message = Object.values(err.errors || {})[0]?.message || 'Validation failed';
    } else if (err.code === 11000) {
        status = 400;
        message = 'Already exists';
    } else if (status >= 500) {
        console.error(err);
        message = 'Something went wrong';
    }

    res.status(status).json({ message });
};
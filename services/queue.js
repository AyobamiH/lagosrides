// Very small in-memory priority queue for ride requests. Not persistent.
const { v4: uuidv4 } = require('uuid');

class RideQueue {
  constructor() {
    this.queue = [];
  }

  enqueue(request) {
    const id = uuidv4();
    this.queue.push({ id, ...request, enqueuedAt: Date.now() });
    return id;
  }

  dequeue() {
    return this.queue.shift();
  }

  peek() {
    return this.queue[0];
  }

  size() {
    return this.queue.length;
  }
}

module.exports = new RideQueue();

// Load environment variables from .env file (centralized)
require('./env');

// Import required modules
const express = require('express'); // Express framework for building APIs
const mongoose = require('mongoose'); // MongoDB object modeling tool
const cors = require('cors'); // Middleware for enabling Cross-Origin Resource Sharing

const app = express(); // Initialize Express app

// Middleware setup
app.use(express.json()); // Parse incoming JSON requests
app.use(cors()); // Enable CORS for all routes

// Basic health check route
app.get('/', (req, res) => {
  res.send('Ride-hailing backend API is running'); // Respond with a simple message
});

// Import routes
const userRoutes = require('./routes/userRoutes'); // Routes for user-related endpoints
const rideRoutes = require('./routes/rideRoutes'); // Routes for ride-related endpoints
const driverRoutes = require('./routes/driverRoutes'); // Routes for driver-related endpoints

// Use routes
app.use('/api/users', userRoutes); // Mount user routes at /api/users
app.use('/api/rides', rideRoutes); // Mount ride routes at /api/rides
app.use('/api/v1/driver', driverRoutes); // Mount driver routes at /api/v1/driver

// MongoDB connection setup
const PORT = process.env.PORT || 5000; // Define the port for the server
const MONGO_URI = process.env.MONGODB_URI; // MongoDB connection string from .env file

mongoose.connect(MONGO_URI) // Connect to MongoDB
  .then(() => {
    console.log('Connected to MongoDB'); // Log successful connection
  })
  .catch(err => {
    console.error('MongoDB connection error:', err); // Log connection errors
  });

module.exports = app; // Export the app instance for testing

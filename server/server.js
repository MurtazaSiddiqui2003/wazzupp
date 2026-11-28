require('dotenv').config();
const http = require('http');
const express = require('express');
const cors = require('cors');
const { Server } = require('socket.io');
const connectDB = require('./config/db');
const authRoutes = require('./routes/authRoutes');
const userRoutes = require('./routes/userRoutes');

const app = express();
const httpServer = http.createServer(app);

function normalizeOrigin(value) {
  return String(value || '').trim().replace(/\/$/, '');
}

const allowedOrigins = new Set([
  'http://localhost:5173',
  'https://wazzupp-ten.vercel.app',
  ...(process.env.CLIENT_URL || '').split(',').map(normalizeOrigin),
].filter(Boolean));

const corsOptions = {
  origin(origin, callback) {
    // Allow server-to-server requests and configured browser origins only.
    if (!origin || allowedOrigins.has(normalizeOrigin(origin))) {
      return callback(null, true);
    }
    return callback(new Error('Origin not allowed by Wazzupp CORS: ' + origin));
  },
  methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization'],
  credentials: true,
  optionsSuccessStatus: 204,
};

app.use(cors(corsOptions));
app.options('*', cors(corsOptions));
app.use(express.json());

app.use('/api/auth', authRoutes);
app.use('/api/users', userRoutes);
app.get('/api/health', (req, res) => res.json({
  success: true,
  app: 'Wazzupp API',
  status: 'running',
  timestamp: new Date().toISOString(),
}));

const io = new Server(httpServer, { cors: corsOptions });
io.on('connection', (socket) => {
  console.log('Socket connected:', socket.id);
  socket.on('disconnect', (reason) => console.log('Socket disconnected:', socket.id, reason));
});

const PORT = process.env.PORT || 5000;
async function startServer() {
  try {
    await connectDB();
    httpServer.listen(PORT, '0.0.0.0', () => {
      console.log('Wazzupp API listening on 0.0.0.0:', PORT);
      console.log('CORS allowed origins:', [...allowedOrigins].join(', '));
    });
  } catch (error) {
    console.error('Server startup failed:', error.message);
    process.exit(1);
  }
}

startServer();

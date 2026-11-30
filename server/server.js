require('dotenv').config();
const http = require('http');
const express = require('express');
const cors = require('cors');
const jwt = require('jsonwebtoken');
const { Server } = require('socket.io');
const connectDB = require('./config/db');
const User = require('./models/User');
const Conversation = require('./models/Conversation');
const authRoutes = require('./routes/authRoutes');
const userRoutes = require('./routes/userRoutes');
const conversationRoutes = require('./routes/conversationRoutes');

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
app.use('/api/conversations', conversationRoutes);
app.get('/api/health', (req, res) => res.json({
  success: true,
  app: 'Wazzupp API',
  status: 'running',
  timestamp: new Date().toISOString(),
}));

const io = new Server(httpServer, { cors: corsOptions });
app.set('io', io);

// Track every active socket per user so one tab closing does not mark
// the account offline while another tab/device is still connected.
const activeSockets = new Map();

io.use(async (socket, next) => {
  try {
    const token = socket.handshake.auth?.token;
    if (!token) return next(new Error('Authentication required.'));
    const decoded = jwt.verify(token, process.env.JWT_SECRET);
    const user = await User.findById(decoded.id).select('_id');
    if (!user) return next(new Error('Account no longer exists.'));
    socket.userId = user._id.toString();
    next();
  } catch (_error) {
    next(new Error('Invalid or expired token.'));
  }
});

io.on('connection', async (socket) => {
  const userId = socket.userId;
  socket.join(`user:${userId}`);
  const sockets = activeSockets.get(userId) || new Set();
  sockets.add(socket.id);
  activeSockets.set(userId, sockets);

  try {
    await User.findByIdAndUpdate(userId, { isOnline: true });
    io.emit('presence:update', { userId, isOnline: true });
    console.log('User online:', userId, 'Socket:', socket.id);
  } catch (error) {
    console.error('Unable to update online presence:', error.message);
  }

  socket.on('conversation:join', async (conversationId) => {
    if (typeof conversationId !== 'string') return;
    try {
      const conversation = await Conversation.findOne({ _id: conversationId, members: userId }).select('_id');
      if (conversation) socket.join(`conversation:${conversationId}`);
    } catch (error) {
      console.error('Conversation room join failed:', error.message);
    }
  });

  socket.on('conversation:leave', (conversationId) => {
    if (typeof conversationId === 'string') socket.leave(`conversation:${conversationId}`);
  });

  socket.on('disconnect', async (reason) => {
    const currentSockets = activeSockets.get(userId);
    if (currentSockets) {
      currentSockets.delete(socket.id);
      if (currentSockets.size > 0) return;
      activeSockets.delete(userId);
    }

    try {
      await User.findByIdAndUpdate(userId, {
        isOnline: false,
        lastSeen: new Date(),
      });
      io.emit('presence:update', { userId, isOnline: false });
      console.log('User offline:', userId, 'Reason:', reason);
    } catch (error) {
      console.error('Unable to update offline presence:', error.message);
    }
  });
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

import express from 'express';
import { createServer } from 'http';
import { Server as SocketIOServer } from 'socket.io';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const server = createServer(app);
const io = new SocketIOServer(server, {
  cors: {
    origin: '*',
    methods: ['GET', 'POST'],
  },
});

// Middleware
app.use(express.static(path.join(__dirname, 'dist')));

// Store connected users
interface ConnectedUser {
  socketId: string;
  userId: string;
  name: string;
  status: 'online' | 'in-call';
}

const connectedUsers = new Map<string, ConnectedUser>();

// Socket.io event handlers
io.on('connection', (socket) => {
  console.log(`User connected: ${socket.id}`);

  socket.on('user-joined', (userData) => {
    const userInfo: ConnectedUser = {
      socketId: socket.id,
      userId: userData.id,
      name: userData.name,
      status: 'online',
    };

    connectedUsers.set(socket.id, userInfo);

    // Broadcast updated users list to all clients
    const usersList = Array.from(connectedUsers.values()).map(u => ({
      id: u.userId,
      name: u.name,
      socketId: u.socketId,
      status: u.status,
    }));

    io.emit('users-list', usersList);
    console.log(`Total connected users: ${connectedUsers.size}`);
  });

  socket.on('call-request', (data) => {
    console.log(`Call request from ${data.from.name} to ${data.to}`);

    // Find the target user's socket
    const targetSocket = Array.from(connectedUsers.entries()).find(
      ([_, user]) => user.userId === data.to
    );

    if (targetSocket) {
      io.to(targetSocket[0]).emit('call-request', {
        from: data.from,
        to: data.to,
      });
    } else {
      socket.emit('user-not-found');
    }
  });

  socket.on('offer', (data) => {
    console.log(`Offer from ${data.from} to ${data.to}`);

    const targetSocket = Array.from(connectedUsers.entries()).find(
      ([_, user]) => user.userId === data.to
    );

    if (targetSocket) {
      io.to(targetSocket[0]).emit('offer', {
        from: data.from,
        offer: data.offer,
      });
    }
  });

  socket.on('answer', (data) => {
    console.log(`Answer from ${data.from} to ${data.to}`);

    const targetSocket = Array.from(connectedUsers.entries()).find(
      ([_, user]) => user.userId === data.to
    );

    if (targetSocket) {
      io.to(targetSocket[0]).emit('answer', {
        from: data.from,
        answer: data.answer,
      });
    }
  });

  socket.on('ice-candidate', (data) => {
    const targetSocket = Array.from(connectedUsers.entries()).find(
      ([_, user]) => user.userId === data.to
    );

    if (targetSocket) {
      io.to(targetSocket[0]).emit('ice-candidate', {
        from: data.from,
        candidate: data.candidate,
      });
    }
  });

  socket.on('call-accepted', (data) => {
    console.log(`Call accepted from ${data.from}`);

    const targetSocket = Array.from(connectedUsers.entries()).find(
      ([_, user]) => user.userId === data.to
    );

    if (targetSocket) {
      io.to(targetSocket[0]).emit('call-accepted', {
        from: data.from,
      });

      // Update user status
      const callerUser = connectedUsers.get(socket.id);
      if (callerUser) {
        callerUser.status = 'in-call';
      }

      const receiverUser = connectedUsers.get(targetSocket[0]);
      if (receiverUser) {
        receiverUser.status = 'in-call';
      }
    }
  });

  socket.on('call-declined', (data) => {
    console.log(`Call declined from ${data.from}`);

    const targetSocket = Array.from(connectedUsers.entries()).find(
      ([_, user]) => user.userId === data.to
    );

    if (targetSocket) {
      io.to(targetSocket[0]).emit('call-declined', {
        from: data.from,
      });
    }
  });

  socket.on('call-ended', (data) => {
    console.log(`Call ended from ${data.from}`);

    const targetSocket = Array.from(connectedUsers.entries()).find(
      ([_, user]) => user.userId === data.to
    );

    // Update user status back to online
    const callerUser = connectedUsers.get(socket.id);
    if (callerUser) {
      callerUser.status = 'online';
    }

    if (targetSocket) {
      const receiverUser = connectedUsers.get(targetSocket[0]);
      if (receiverUser) {
        receiverUser.status = 'online';
      }

      io.to(targetSocket[0]).emit('call-ended', {
        from: data.from,
      });
    }

    // Broadcast updated users list
    const usersList = Array.from(connectedUsers.values()).map(u => ({
      id: u.userId,
      name: u.name,
      socketId: u.socketId,
      status: u.status,
    }));

    io.emit('users-list', usersList);
  });

  socket.on('disconnect', () => {
    const user = connectedUsers.get(socket.id);
    connectedUsers.delete(socket.id);

    console.log(`User disconnected: ${socket.id} (${user?.name})`);
    console.log(`Total connected users: ${connectedUsers.size}`);

    // Broadcast updated users list
    const usersList = Array.from(connectedUsers.values()).map(u => ({
      id: u.userId,
      name: u.name,
      socketId: u.socketId,
      status: u.status,
    }));

    io.emit('users-list', usersList);
  });

  socket.on('error', (error) => {
    console.error(`Socket error: ${error}`);
  });
});

const PORT = process.env.PORT || 3001;

server.listen(PORT, () => {
  console.log(`Signaling server running on port ${PORT}`);
});

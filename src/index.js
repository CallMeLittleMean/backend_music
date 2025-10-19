import express from 'express';
import cors from 'cors';
import dotenv from 'dotenv';
import multer from 'multer';
import { v2 as cloudinary } from 'cloudinary';
import mongoose from 'mongoose';
import { customAlphabet } from 'nanoid';
import path from 'path';
import { fileURLToPath } from 'url';
import fs from 'fs';

// Ensure we load the .env file next to this server code (works no matter the CWD)
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
dotenv.config({ path: path.resolve(__dirname, '../.env') });

const app = express();
app.use(cors());
app.use(express.json());

const nanoid = customAlphabet('0123456789abcdefghijklmnopqrstuvwxyz', 10);

const FileSchema = new mongoose.Schema({
  id: { type: String, unique: true },
  originalName: String,
  size: Number,
  cloudinaryPublicId: String,
  cloudinaryUrl: String,
}, { timestamps: true });

const FileModel = mongoose.model('File', FileSchema);

const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    const dir = path.resolve(__dirname, '../uploads');
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    cb(null, dir);
  },
  filename: (req, file, cb) => {
    cb(null, `${Date.now()}-${file.originalname}`);
  }
});

const upload = multer({
  storage,
  fileFilter: (req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    if (ext !== '.mp3' && file.mimetype !== 'audio/mpeg') {
      return cb(new Error('Only MP3 files are allowed'));
    }
    cb(null, true);
  },
  limits: { fileSize: 50 * 1024 * 1024 }
});

cloudinary.config({
  cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
  api_key: process.env.CLOUDINARY_API_KEY,
  api_secret: process.env.CLOUDINARY_API_SECRET
});

// Validate Cloudinary envs early to avoid confusing runtime errors
const missingCloudinary = ['CLOUDINARY_CLOUD_NAME', 'CLOUDINARY_API_KEY', 'CLOUDINARY_API_SECRET']
  .filter((k) => !process.env[k] || String(process.env[k]).trim() === '');
if (missingCloudinary.length) {
  console.error('Missing Cloudinary environment variables:', missingCloudinary.join(', '));
  console.error('Ensure music/server/.env has those keys without quotes and the server was restarted.');
  process.exit(1);
}

app.get('/health', (req, res) => res.json({ ok: true }));

app.post('/api/files', upload.single('file'), async (req, res) => {
  try {
    if (!req.file) return res.status(400).json({ message: 'No file uploaded' });

    const fileId = nanoid();
    const result = await cloudinary.uploader.upload(req.file.path, {
      resource_type: 'raw',
      folder: 'music-share',
      public_id: fileId
    });

    const doc = await FileModel.create({
      id: fileId,
      originalName: req.file.originalname,
      size: req.file.size,
      cloudinaryPublicId: result.public_id,
      cloudinaryUrl: result.secure_url
    });

    try { fs.unlinkSync(req.file.path); } catch {}

    res.json({ id: doc.id, originalName: doc.originalName, sizeMB: doc.size / (1024*1024) });
  } catch (e) {
    console.error(e);
    res.status(500).json({ message: 'Upload failed' });
  }
});

app.get('/api/files/:id', async (req, res) => {
  const doc = await FileModel.findOne({ id: req.params.id });
  if (!doc) return res.status(404).json({ message: 'Not found' });
  res.json({ id: doc.id, originalName: doc.originalName, sizeMB: doc.size / (1024*1024) });
});

app.get('/api/files/:id/download', async (req, res) => {
  const doc = await FileModel.findOne({ id: req.params.id });
  if (!doc) return res.status(404).json({ message: 'Not found' });

  // Cloudinary raw file download
  res.redirect(doc.cloudinaryUrl);
});

const PORT = process.env.PORT || 5000;

async function start() {
  const mongo = process.env.MONGO_URL || 'mongodb://127.0.0.1:27017/musicshare';
  await mongoose.connect(mongo);
  app.listen(PORT, () => console.log(`Server listening on ${PORT}`));
}

start().catch((e) => {
  console.error('Failed to start server', e);
  process.exit(1);
});

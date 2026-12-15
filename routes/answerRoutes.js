const express = require('express');
const router = express.Router();
const mongoose = require('mongoose');
const Answer = require('../models/answer');
const QuizQuestion = require('../models/quizQuestion'); 
const checkAuth = require('../middlewares/authMiddleware');
const Quiz = require('../models/quiz');
const MAX_BYTES = 450; // MyMemory's limit is 500, leave some headroom

function chunkText(text) {
  const sentences = text.match(/[^。！？!?.\n]+[。！？!?.\n]*/g) || [text];
  const chunks = [];
  let current = '';
  const flush = () => {
    if (current.trim()) chunks.push(current.trim());
    current = '';
  };

  for (const s of sentences) {
    if (Buffer.byteLength(current + s) <= MAX_BYTES) {
      current += s;
      continue;
    }
    flush();
    if (Buffer.byteLength(s) <= MAX_BYTES) {
      current = s;
      continue;
    }
    // a single very long sentence: split it character by character
    for (const ch of s) {
      if (Buffer.byteLength(current + ch) > MAX_BYTES) flush();
      current += ch;
    }
  }
  flush();
  return chunks;
}

async function translateWithMyMemory(text) {
  const parts = [];
  for (const chunk of chunkText(text)) {
    const params = new URLSearchParams({ q: chunk, langpair: 'zh-CN|en' });
    if (process.env.MYMEMORY_EMAIL) params.set('de', process.env.MYMEMORY_EMAIL);

    const r = await fetch(`https://api.mymemory.translated.net/get?${params}`);
    const data = await r.json();

    // Check the status: when the daily quota runs out, the "translation"
    // field can contain a warning message, which we must not save as a translation.
    if (Number(data.responseStatus) !== 200) {
      throw new Error(data.responseDetails || 'MyMemory error');
    }
    parts.push(data.responseData.translatedText);
  }
  return parts.join(' ');
}

router.post('/:answerId/translate', checkAuth, async (req, res) => {
  const { answerId } = req.params;
  if (!mongoose.Types.ObjectId.isValid(answerId)) {
    return res.status(400).json({ message: 'Invalid answer ID format' });
  }

  try {
    const answer = await Answer.findById(answerId);
    if (!answer) return res.status(404).json({ message: 'Answer not found' });

    // Only the quiz owner can translate (each call costs money)
    const ownsQuiz = await Quiz.exists({
      quizPin: answer.quizPin,
      createdBy: req.userData.userId
    });
    if (!ownsQuiz) return res.status(403).json({ message: 'Not allowed' });

    // Return cached translation if we already have one
    if (answer.translatedText) {
      return res.json({ translatedText: answer.translatedText, cached: true });
    }

    const translatedText = await translateWithMyMemory(answer.answerText);
    answer.translatedText = translatedText;
    answer.translatedAt = new Date();
    await answer.save();

    res.json({ translatedText, cached: false });
  } catch (error) {
    console.error('Translate error:', error.message);
    res.status(500).json({ message: 'Failed to translate answer' });
  }
});


router.post('/submit', async (req, res) => {
  try {
const { quizPin, questionId, answerText, userName } = req.body;
    
    if (!quizPin || isNaN(quizPin)) {
      console.error('Invalid quiz pin:', quizPin);
      return res.status(400).json({ message: 'Valid quiz pin required' });
    }
    
    if (!mongoose.Types.ObjectId.isValid(questionId)) {
      console.error('Invalid question ID:', questionId);
      return res.status(400).json({ message: 'Invalid question ID format' });
    }

    if (!answerText || typeof answerText !== 'string') {
      console.error('Invalid answer text:', answerText);
      return res.status(400).json({ message: 'Valid answer text required' });
    }

    const questionExists = await QuizQuestion.exists({ _id: questionId });
    if (!questionExists) {
      console.error('Question not found:', questionId);
      return res.status(404).json({ message: 'Question not found' });
    }

    if (!userName || typeof userName !== 'string') {
  console.error('Invalid user name:', userName);
  return res.status(400).json({ message: 'Valid user name required' });
}

  const newAnswer = new Answer({
  quizPin: Number(quizPin),
  questionId: new mongoose.Types.ObjectId(questionId),
  answerText,
  userName
});
    const savedAnswer = await newAnswer.save();
    res.status(201).json(savedAnswer);
  } catch (error) {
    console.error('Submission Error:', error.message);
    console.error('Error stack:', error.stack);
    res.status(500).json({ 
      message: 'Error submitting answer',
      error: error.message
    });
  }
});



// routes/answerRoutes.js
router.get('/:questionId', async (req, res) => {
  try {
      const questionId = req.params.questionId;

      if (!mongoose.Types.ObjectId.isValid(questionId)) {
          return res.status(400).json({ message: 'Invalid question ID' });
      }

      const answers = await Answer.find({
          questionId: new mongoose.Types.ObjectId(questionId)
      }).populate('userId', 'username');
      res.status(200).json(answers);
  } catch (error) {
      res.status(500).json({ message: 'Error fetching answers' });
  }
});

// Delete all answers for a specific question
router.delete('/question/:questionId/delete', async (req, res) => {
  const { questionId } = req.params;
  if (!mongoose.Types.ObjectId.isValid(questionId)) {
    return res.status(400).json({ message: 'Invalid question ID format' });
  }
  try {
    const result = await Answer.deleteMany({ questionId: questionId });
    res.json({ message: `${result.deletedCount} answers deleted for question ${questionId}` });
  } catch (error) {
    console.error('Error deleting answers by question ID:', error);
    res.status(500).json({ message: 'Error deleting answers for this question' });
  }
});

// Delete a single answer by ID
router.delete('/:answerId/delete', async (req, res) => {
  const { answerId } = req.params;
  if (!mongoose.Types.ObjectId.isValid(answerId)) {
    return res.status(400).json({ message: 'Invalid answer ID format' });
  }
  try {
    const deletedAnswer = await Answer.findByIdAndDelete(answerId);
    if (!deletedAnswer) {
      return res.status(404).json({ message: 'Answer not found' });
    }
    res.json({ message: 'Answer deleted successfully' });
  } catch (error) {
    console.error('Error deleting answer:', error);
    res.status(500).json({ message: 'Error deleting this answer' });
  }
});

module.exports = router;
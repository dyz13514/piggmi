const { createDetailPage } = require('../../services/journal-pages.js');
Page(createDetailPage('memory', wx, () => getApp()));

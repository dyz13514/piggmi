const { createDetailPage } = require('../../services/journal-pages.js');
Page(createDetailPage('moment', wx, () => getApp()));

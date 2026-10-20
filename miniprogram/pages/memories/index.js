const { createMemoryPage } = require('../../services/memory-calendar.js');
Page(createMemoryPage(wx, () => getApp()));

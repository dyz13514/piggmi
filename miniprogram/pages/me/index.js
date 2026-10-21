const { createCouplePage } = require('../../services/couple-page.js');
Page({...createCouplePage(wx, () => getApp()),allowGuest:true});

const {createPeriodPage}=require('../../services/period-page.js');
Page(createPeriodPage(wx,()=>getApp()));

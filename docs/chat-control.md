# Chat control

### Setting up the application

The owner performs this setup in the Discord Developer Portal. The page does not repeat it: until
the first passing check its header links here with **Setup guide ↗**.

1. Create an application and copy its Public key. No Application ID is entered.
2. On the Bot page, reset and copy the token and turn on **Message Content Intent**; the adapter
   requests it and Discord refuses a connection without it. Other privileged intents are not needed.
3. Leave **Interactions Endpoint URL** empty. With a URL set, Discord sends interactions there
   instead of over AgentEasel's Gateway connection.
4. Invite the bot with the `bot` and `applications.commands` scopes and the permissions View
   Channels, Send Messages, Send Messages in Threads, Create Public Threads, Manage Threads, Read
   Message History, Add Reactions and Attach Files. One application can serve several servers; no
   server (Guild) ID is configured.
5. Keep the AgentEasel backend running. AgentEasel registers `/factory reset` itself when Chat control
   turns On.
